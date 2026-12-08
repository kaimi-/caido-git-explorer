/**
 * The packed-object source: the bridge that lets isomorphic-git browse a packed
 * repository lazily, one object at a time, without ever whole-downloading a
 * packfile on its own.
 *
 * How it stays lazy: `mountInto(fs)` wraps the virtual filesystem's `readFile`.
 * When isomorphic-git reads a loose object path and it 404s, we resolve that
 * oid from the packfile(s) via the ranged reader + delta resolver and hand back
 * a *synthetic loose object* (`deflate("<type> <size>\0"+data)`). isomorphic-git
 * inflates it exactly as if it had been a loose file, none the wiser. Because
 * `readdir('objects/pack')` stays empty, isomorphic-git never tries to read a
 * pack itself — all pack access goes through our Range requests.
 *
 * Fallback (Review Focus): if the server ignores a Range request and returns the
 * whole pack (200, not 206), we switch that pack to "whole-pack mode": the full
 * body we already received is gated by `maxPackBytes` and a confirmation
 * callback, then kept in memory and sliced locally — so resolution continues
 * without another download and without surprising the user with a huge transfer.
 *
 * Pack-change detection (Review Focus): pack offsets are cached per `.idx`,
 * keyed by the pack checksum in its trailer. `reset()` drops all cached state so
 * the next read re-fetches `info/packs` and the indexes — the path the toolbar's
 * Refresh uses after a target's pack may have changed, so stale offsets are
 * never applied to a new pack.
 */
import { inflateCapped } from "./bytes";
import type { GitFetcher } from "./fetcher";
import type { PromiseFs } from "./httpFs";
import { MAX_OBJECT_BYTES } from "./limits";
import {
  type ParsedIdx,
  parseIdx,
  readPackedRaw,
  readPackedRawAt,
} from "./packReader";
import {
  type GitTypeName,
  type ObjectSources,
  type PackSource,
  type ResolvedObject,
  type ResolveResult,
  resolveVerified,
} from "./packResolve";

export type ObjectSourceCfg = {
  maxDeltaDepth?: number;
  /** Cap on a whole-pack fallback download (bytes). */
  maxPackBytes?: number;
  maxObjectBytes?: number;
  /** Asked before a whole-pack fallback download is accepted. */
  confirmWholePack?: (
    packName: string,
    size: number,
  ) => Promise<boolean> | boolean;
};

export type ObjectSource = {
  /** Resolve an oid: loose first, then packed. */
  readObject(oid: string): Promise<ResolveResult>;
  /** Resolve an oid from packs only (loose already attempted by the caller). */
  readPacked(oid: string): Promise<ResolveResult>;
  /** Wrap a virtual FS so packed oids read as synthetic loose objects. */
  mountInto(fs: PromiseFs): void;
  /** Drop all cached pack state (indexes, offsets, whole-pack bodies). */
  reset(): void;
};

type PackState = {
  name: string;
  idx: ParsedIdx;
  checksum: string;
  /** Set when in whole-pack mode: the full pack body, sliced locally. */
  whole?: Uint8Array;
  /** Set when a ranged read came back as a full 200 (server ignores Range). */
  wholeBytes?: Uint8Array;
  needsWholePack?: boolean;
};

const DEFAULT_MAX_PACK_BYTES = 100 * 1024 * 1024;
const RANGE_UNSUPPORTED = "RANGE_UNSUPPORTED";

const TYPE_NUM: Record<GitTypeName, number> = {
  commit: 1,
  tree: 2,
  blob: 3,
  tag: 4,
};
const TYPE_NAME_BY_NUM: Record<number, GitTypeName> = {
  1: "commit",
  2: "tree",
  3: "blob",
  4: "tag",
};

function loosePath(oid: string): string {
  return `.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;
}

function normalize(path: string): string {
  return path.replace(/^\.\//, "");
}

function inflateZlib(deflated: Uint8Array): Promise<Uint8Array> {
  return inflateCapped(deflated, MAX_OBJECT_BYTES, "deflate");
}

async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  const body = new Response(raw).body!;
  const out = await new Response(
    body.pipeThrough(new CompressionStream("deflate")),
  ).arrayBuffer();
  return new Uint8Array(out);
}

/** Parse a loose object's inflated bytes: "<type> <size>\0<content>". */
function unwrapLoose(inflated: Uint8Array): ResolvedObject | null {
  const sp = inflated.indexOf(0x20);
  const nul = inflated.indexOf(0x00, sp + 1);
  if (sp < 0 || nul < 0) return null;
  const type = new TextDecoder().decode(
    inflated.subarray(0, sp),
  ) as GitTypeName;
  if (!(type in TYPE_NUM)) return null;
  return { type, data: inflated.subarray(nul + 1) };
}

/** Build the synthetic loose (deflated) bytes for a resolved object. */
async function synthLoose(
  type: GitTypeName,
  data: Uint8Array,
): Promise<Uint8Array> {
  const header = new TextEncoder().encode(`${type} ${data.length}\0`);
  const full = new Uint8Array(header.length + data.length);
  full.set(header, 0);
  full.set(data, header.length);
  return deflateZlib(full);
}

export function createObjectSource(
  fetcher: GitFetcher,
  cfg: ObjectSourceCfg = {},
): ObjectSource {
  const maxDeltaDepth = cfg.maxDeltaDepth ?? 50;
  const maxPackBytes = cfg.maxPackBytes ?? DEFAULT_MAX_PACK_BYTES;
  const maxObjectBytes = cfg.maxObjectBytes;

  let packs: Map<string, PackState> | null = null;
  let loadPromise: Promise<void> | null = null;

  async function loadPacks(): Promise<void> {
    const next = new Map<string, PackState>();
    const list = await fetcher(".git/objects/info/packs");
    if (list.bytes) {
      const text = new TextDecoder().decode(list.bytes);
      for (const m of text.matchAll(/^P\s+(pack-[0-9a-f]+)\.pack/gm)) {
        const name = m[1]!;
        const idxRes = await fetcher(`.git/objects/pack/${name}.idx`);
        if (!idxRes.bytes) continue;
        // A corrupt/truncated .idx must not sink the whole repo: skip just this
        // pack (owner rule: partial repositories never fail). Objects in the
        // other, valid packs stay readable.
        let idx;
        try {
          idx = parseIdx(idxRes.bytes);
        } catch {
          continue;
        }
        next.set(name, { name, idx, checksum: idx.packChecksum });
      }
    }
    packs = next;
  }

  function ensurePacks(): Promise<void> {
    if (packs) return Promise.resolve();
    if (!loadPromise)
      loadPromise = loadPacks().finally(() => (loadPromise = null));
    return loadPromise;
  }

  /** A per-pack fetcher: serves whole-pack mode from memory; otherwise detects
   * a server that ignored Range (full 200) and flags a whole-pack fallback. */
  function packFetcher(entry: PackState): GitFetcher {
    return async (path, range) => {
      if (
        entry.whole &&
        range &&
        normalize(path).endsWith(`${entry.name}.pack`)
      ) {
        const slice = entry.whole.subarray(range[0], range[1] + 1);
        return {
          bytes: slice,
          status: 206,
          byteLength: slice.length,
          cacheHit: true,
          fromRange: true,
        };
      }
      const r = await fetcher(path, range);
      if (range && r.bytes && !r.fromRange && r.status === 200) {
        entry.wholeBytes = r.bytes; // the full body the server sent anyway
        entry.needsWholePack = true;
        const e = new Error(
          `server ignored Range for ${entry.name}`,
        ) as Error & { code: string };
        e.code = RANGE_UNSUPPORTED;
        throw e;
      }
      return r;
    };
  }

  function buildSources(): ObjectSources {
    const sourceFor = (entry: PackState): PackSource => {
      const pf = packFetcher(entry);
      return {
        name: entry.name,
        readRaw: (oid) =>
          readPackedRaw(pf, entry.name, entry.idx, oid, { maxObjectBytes }),
        readRawAt: (off) =>
          readPackedRawAt(pf, entry.name, entry.idx, off, { maxObjectBytes }),
      };
    };
    return {
      packForOid: (oid) => {
        for (const entry of packs!.values()) {
          if (entry.idx.byOid(oid)) return sourceFor(entry);
        }
        return null;
      },
      readLoose: async (oid) => {
        const r = await fetcher(loosePath(oid));
        if (!r.bytes) return null;
        try {
          return unwrapLoose(await inflateZlib(r.bytes));
        } catch {
          return null;
        }
      },
      maxDeltaDepth,
      maxObjectBytes,
    };
  }

  async function enterWholePack(entry: PackState): Promise<boolean> {
    if (entry.whole) return true;
    const bytes = entry.wholeBytes;
    if (!bytes) return false;
    if (bytes.length > maxPackBytes) return false;
    const ok = (await cfg.confirmWholePack?.(entry.name, bytes.length)) ?? true;
    if (!ok) return false;
    entry.whole = bytes;
    entry.needsWholePack = false;
    return true;
  }

  async function readPacked(oid: string): Promise<ResolveResult> {
    await ensurePacks();
    let result = await resolveVerified(buildSources(), oid);
    if ("unavailable" in result) {
      const pending = [...packs!.values()].filter(
        (p) => p.needsWholePack && !p.whole,
      );
      if (pending.length) {
        let entered = false;
        for (const p of pending) entered = (await enterWholePack(p)) || entered;
        if (entered) result = await resolveVerified(buildSources(), oid);
      }
    }
    return result;
  }

  async function readObject(oid: string): Promise<ResolveResult> {
    const r = await fetcher(loosePath(oid));
    if (r.bytes) {
      try {
        const loose = unwrapLoose(await inflateZlib(r.bytes));
        if (loose) return loose;
      } catch {
        /* fall through to packed */
      }
    }
    return readPacked(oid);
  }

  function mountInto(fs: PromiseFs): void {
    const orig = fs.promises.readFile.bind(fs.promises);
    fs.promises.readFile = async (path, opts) => {
      const key = normalize(typeof path === "string" ? path : String(path));
      const m = /^(?:\.git\/)?objects\/([0-9a-f]{2})\/([0-9a-f]{38})$/.exec(
        key,
      );
      if (!m) return orig(path, opts);
      try {
        return await orig(path, opts); // loose hit
      } catch (e) {
        if ((e as { code?: string }).code !== "ENOENT") throw e;
      }
      const oid = m[1]! + m[2]!;
      const resolved = await readPacked(oid);
      if ("unavailable" in resolved) {
        const err = new Error(
          `ENOENT: packed object unavailable: ${oid}`,
        ) as Error & {
          code: string;
        };
        err.code = "ENOENT";
        throw err;
      }
      const synthetic = await synthLoose(resolved.type, resolved.data);
      const encoding = typeof opts === "string" ? opts : opts?.encoding;
      return encoding ? new TextDecoder().decode(synthetic) : synthetic;
    };

    // Keep the pack directory empty for isomorphic-git while the ranged reader
    // is active, so it never tries to read a whole packfile itself. Discovery
    // may still synthesize the real listing at the httpFs layer for other uses.
    const origReaddir = fs.promises.readdir.bind(fs.promises);
    fs.promises.readdir = async (path: string) => {
      if (
        normalize(typeof path === "string" ? path : String(path)).endsWith(
          "objects/pack",
        )
      ) {
        return [];
      }
      return origReaddir(path);
    };
  }

  function reset(): void {
    packs = null;
    loadPromise = null;
  }

  return { readObject, readPacked, mountInto, reset };
}

export { TYPE_NAME_BY_NUM };
