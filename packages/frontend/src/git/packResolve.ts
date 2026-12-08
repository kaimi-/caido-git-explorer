/**
 * Git delta resolution over packed objects.
 *
 * A packed object may be a plain object or a delta (OFS_DELTA → base located by
 * byte offset in the same pack; REF_DELTA → base located by oid, possibly in
 * another pack or loose). `resolvePacked` walks the base chain, applies each
 * delta, and returns the fully reconstructed object. It is:
 *  - depth-bounded (`maxDeltaDepth`) so a pathological chain can't run away,
 *  - cycle-safe (a `seen` set over oid and pack@offset identities), and
 *  - partial-tolerant: a missing or unreachable base yields `{unavailable}`
 *    rather than a throw or a hang, so one broken object never blocks the rest.
 */
import { MAX_OBJECT_BYTES, ResourceLimitError } from "./limits";
import { gitObjectSha1, type RawPackObject } from "./packReader";

export type GitTypeName = "commit" | "tree" | "blob" | "tag";

const TYPE_NAME: Record<number, GitTypeName> = {
  1: "commit",
  2: "tree",
  3: "blob",
  4: "tag",
};

export type ResolvedObject = { type: GitTypeName; data: Uint8Array };
export type Unavailable = { unavailable: true; reason: string };
export type ResolveResult = ResolvedObject | Unavailable;

/** One packfile's reader surface, as `resolvePacked` needs it. */
export type PackSource = {
  name: string;
  /** Read the raw packed object for an oid this pack contains. */
  readRaw(oid: string): Promise<RawPackObject>;
  /** Read the raw packed object at a byte offset (OFS_DELTA base). */
  readRawAt(offset: number): Promise<RawPackObject>;
};

/** Where objects come from: packs (by oid) plus a loose fallback. */
export type ObjectSources = {
  /** The pack that contains `oid`, or undefined if no loaded pack does. */
  packForOid(oid: string): PackSource | undefined;
  /** Loose fallback for an oid, or undefined when not present loose. */
  readLoose(oid: string): Promise<ResolvedObject | undefined>;
  maxDeltaDepth: number;
  /** Cap on a reconstructed object's size (delta target); defaults applied. */
  maxObjectBytes?: number;
};

function isDelta(
  raw: RawPackObject,
): raw is Extract<RawPackObject, { baseRef: unknown }> {
  return "baseRef" in raw;
}

/** Read a LEB128 varint (low-order group first); returns value and byte length. */
function readVarint(
  buf: Uint8Array,
  pos: number,
): { value: number; len: number } {
  let value = 0;
  let shift = 0;
  let i = 0;
  let c: number;
  do {
    c = buf[pos + i] ?? 0;
    value += (c & 0x7f) * 2 ** shift; // multiply to stay exact past 31 bits
    shift += 7;
    i++;
  } while (c & 0x80);
  return { value, len: i };
}

/**
 * Apply a git delta buffer to a base object, producing the target bytes.
 * Delta = source-size varint, target-size varint, then copy/insert ops.
 */
export function applyDelta(
  base: Uint8Array,
  delta: Uint8Array,
  maxOut: number = MAX_OBJECT_BYTES,
): Uint8Array {
  let p = 0;
  const src = readVarint(delta, p);
  p += src.len;
  if (src.value !== base.length) {
    throw new Error(
      `delta source size ${src.value} != base length ${base.length}`,
    );
  }
  const tgt = readVarint(delta, p);
  p += tgt.len;

  // Bound the declared target size BEFORE allocating: the delta stream is
  // attacker-controlled, so a tiny delta can declare a multi-GB target and OOM
  // the tab. This closes the decompression-bomb gap on the delta path.
  if (tgt.value > maxOut) {
    throw new ResourceLimitError(
      `delta target size ${tgt.value} exceeds cap ${maxOut}`,
    );
  }

  const out = new Uint8Array(tgt.value);
  let outPos = 0;
  while (p < delta.length) {
    const cmd = delta[p++]!;
    if (cmd & 0x80) {
      // Copy from base: optional little-endian offset and size bytes.
      let offset = 0;
      let size = 0;
      if (cmd & 0x01) offset |= delta[p++]!;
      if (cmd & 0x02) offset |= delta[p++]! << 8;
      if (cmd & 0x04) offset |= delta[p++]! << 16;
      if (cmd & 0x08) offset |= delta[p++]! * 2 ** 24;
      if (cmd & 0x10) size |= delta[p++]!;
      if (cmd & 0x20) size |= delta[p++]! << 8;
      if (cmd & 0x40) size |= delta[p++]! << 16;
      if (size === 0) size = 0x10000;
      if (offset + size > base.length)
        throw new Error("delta copy out of base range");
      out.set(base.subarray(offset, offset + size), outPos);
      outPos += size;
    } else if (cmd !== 0) {
      // Insert `cmd` literal bytes from the delta stream.
      out.set(delta.subarray(p, p + cmd), outPos);
      outPos += cmd;
      p += cmd;
    } else {
      throw new Error("invalid delta opcode 0x00");
    }
  }
  if (outPos !== tgt.value)
    throw new Error(`delta produced ${outPos} bytes, expected ${tgt.value}`);
  return out;
}

/** Fully resolve an oid to a concrete object, applying any delta chain. */
export async function resolvePacked(
  sources: ObjectSources,
  oid: string,
): Promise<ResolveResult> {
  return resolveOid(sources, oid, 0, new Set<string>());
}

async function resolveOid(
  sources: ObjectSources,
  oid: string,
  depth: number,
  seen: Set<string>,
): Promise<ResolveResult> {
  const pack = sources.packForOid(oid);
  if (!pack) {
    const loose = await sources.readLoose(oid);
    return loose ?? { unavailable: true, reason: "missing" };
  }
  const key = `oid:${oid}`;
  if (seen.has(key)) return { unavailable: true, reason: "cycle" };
  seen.add(key);
  let raw: RawPackObject;
  try {
    raw = await pack.readRaw(oid);
  } catch {
    return { unavailable: true, reason: "missing" };
  }
  return resolveRaw(sources, pack, raw, depth, seen);
}

async function resolveRaw(
  sources: ObjectSources,
  pack: PackSource,
  raw: RawPackObject,
  depth: number,
  seen: Set<string>,
): Promise<ResolveResult> {
  if (!isDelta(raw)) {
    const type = TYPE_NAME[raw.type];
    if (!type) return { unavailable: true, reason: `unknown type ${raw.type}` };
    return { type, data: raw.data };
  }
  if (depth >= sources.maxDeltaDepth)
    return { unavailable: true, reason: "depth" };

  let base: ResolveResult;
  if (raw.baseRef.kind === "ref") {
    base = await resolveOid(sources, raw.baseRef.value, depth + 1, seen);
  } else {
    const off = raw.baseRef.value;
    const okey = `${pack.name}@${off}`;
    if (seen.has(okey)) return { unavailable: true, reason: "cycle" };
    seen.add(okey);
    let baseRaw: RawPackObject;
    try {
      baseRaw = await pack.readRawAt(off);
    } catch {
      return { unavailable: true, reason: "missing" };
    }
    base = await resolveRaw(sources, pack, baseRaw, depth + 1, seen);
  }
  if ("unavailable" in base) return base;
  try {
    const cap = sources.maxObjectBytes ?? MAX_OBJECT_BYTES;
    return { type: base.type, data: applyDelta(base.data, raw.data, cap) };
  } catch (e) {
    return {
      unavailable: true,
      reason: e instanceof Error ? e.message : "delta failed",
    };
  }
}

/**
 * Resolve an oid and verify the reconstructed object actually hashes to it.
 * isomorphic-git trusts the synthetic-loose bytes we hand it, so if a packfile
 * changed between the `.idx` fetch and a later ranged `.pack` read (server
 * re-gc), a stale offset could splice a *different* valid-looking object. This
 * guard catches that: a hash mismatch is reported unavailable, never shown as
 * the requested object's content.
 */
export async function resolveVerified(
  sources: ObjectSources,
  oid: string,
): Promise<ResolveResult> {
  const result = await resolvePacked(sources, oid);
  if ("unavailable" in result) return result;
  const actual = await gitObjectSha1(result.type, result.data);
  if (actual !== oid) {
    return { unavailable: true, reason: `oid mismatch (got ${actual})` };
  }
  return result;
}
