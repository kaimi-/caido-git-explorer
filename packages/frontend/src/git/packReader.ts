/**
 * Minimal, dependency-free packfile object reader.
 *
 * It fetches a pack's `.idx` (v2), locates one object's byte offset, issues a
 * single HTTP Range request for just that object's slice of the `.pack`,
 * inflates it, and verifies its SHA-1. This is the proof that packed
 * repositories can stay lazy — no whole-pack download. Delta objects
 * (OFS_DELTA / REF_DELTA) and their dependency chains are out of scope here and
 * are rejected with code `DELTA_UNSUPPORTED`; full delta resolution lands in
 * Phase 6. Uses only web-standard APIs (DataView, DecompressionStream,
 * crypto.subtle) so it behaves identically in the Caido frontend and in tests.
 */
import { inflateCapped } from "./bytes";
import type { GitFetcher } from "./fetcher";

export type PackObjectType = "commit" | "tree" | "blob" | "tag";

export type PackIndexEntry = { oid: string; offset: number };

export type PackReadResult = {
  oid: string;
  type: PackObjectType;
  bytes: Uint8Array;
  verified: boolean;
};

const IDX_V2_MAGIC = 0xff744f63; // "\377tOc"
const PACK_TRAILER = 20; // 20-byte SHA-1 pack checksum at EOF
const LAST_OBJECT_WINDOW = 16 * 1024 * 1024; // bound an open-ended last-object read

const TYPE_NAMES: Record<number, PackObjectType> = {
  1: "commit",
  2: "tree",
  3: "blob",
  4: "tag",
};

function framingError(message: string): Error & { code: string } {
  const e = new Error(message) as Error & { code: string };
  e.code = "PACK_FRAMING";
  return e;
}

function deltaUnsupported(type: number): Error & { code: string } {
  const e = new Error(
    `pack delta object (type ${type}) is not supported by the minimal reader`,
  ) as Error & { code: string };
  e.code = "DELTA_UNSUPPORTED";
  return e;
}

function toHex(buf: Uint8Array, start: number, len: number): string {
  let s = "";
  for (let i = 0; i < len; i++)
    s += (buf[start + i] ?? 0).toString(16).padStart(2, "0");
  return s;
}

/** An idx entry augmented with the next object's offset (byte-length bound). */
export type OrderedPackEntry = PackIndexEntry & {
  nextOffset: number | undefined;
};

/** A parsed v2 pack index with oid lookup and offset ordering. */
export type ParsedIdx = {
  /** The 20-byte pack SHA-1 (hex) recorded in the idx trailer. */
  packChecksum: string;
  /** Locate an object's offset by oid, or undefined if absent. */
  byOid(oid: string): { offset: number } | undefined;
  /** All entries in idx (oid-sorted) order. */
  entries(): PackIndexEntry[];
  /** Entries sorted by pack offset, each carrying the following offset. */
  ordered(): OrderedPackEntry[];
};

/**
 * Parse a v2 pack index (`\377tOc`, version 2): fanout, oid table, CRC table,
 * 4-byte offsets, and the 8-byte large-offset table. Exposes oid lookup, the
 * raw entries, an offset-ordered view (so a packed object's byte length is
 * bounded by the next object's offset), and the pack checksum from the trailer.
 */
export function parseIdx(idx: Uint8Array): ParsedIdx {
  const dv = new DataView(idx.buffer, idx.byteOffset, idx.byteLength);
  if (dv.getUint32(0) !== IDX_V2_MAGIC) {
    throw framingError("unsupported pack index (missing v2 magic)");
  }
  const version = dv.getUint32(4);
  if (version !== 2)
    throw framingError(`unsupported pack index version ${version}`);

  const fanoutBase = 8;
  const count = dv.getUint32(fanoutBase + 255 * 4);
  const namesBase = fanoutBase + 256 * 4;
  const crcBase = namesBase + count * 20;
  const offBase = crcBase + count * 4;
  const largeBase = offBase + count * 4;

  const entries: PackIndexEntry[] = [];
  const index = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const oid = toHex(idx, namesBase + i * 20, 20);
    const off32 = dv.getUint32(offBase + i * 4);
    const offset =
      off32 & 0x80000000
        ? Number(dv.getBigUint64(largeBase + (off32 & 0x7fffffff) * 8))
        : off32;
    entries.push({ oid, offset });
    index.set(oid, offset);
  }

  // The idx ends with packChecksum (20) then the idx's own checksum (20).
  const packChecksum = toHex(idx, idx.length - 40, 20);

  let orderedCache: OrderedPackEntry[] | undefined;
  const ordered = (): OrderedPackEntry[] => {
    if (!orderedCache) {
      const sorted = [...entries].sort((a, b) => a.offset - b.offset);
      orderedCache = sorted.map((e, i) => ({
        ...e,
        nextOffset: i + 1 < sorted.length ? sorted[i + 1]!.offset : undefined,
      }));
    }
    return orderedCache;
  };

  return {
    packChecksum,
    byOid: (oid) => {
      const offset = index.get(oid);
      return offset === undefined ? undefined : { offset };
    },
    entries: () => entries,
    ordered,
  };
}

/** Parse a v2 pack index into its oid/offset entries (index order). */
export function parsePackIndex(idx: Uint8Array): PackIndexEntry[] {
  return parseIdx(idx).entries();
}

/** Parse a packed-object header: type, uncompressed size, and header length. */
function parseObjectHeader(buf: Uint8Array): {
  type: number;
  size: number;
  headerLen: number;
} {
  let c = buf[0] ?? 0;
  const type = (c >> 4) & 0x07;
  let size = c & 0x0f;
  let shift = 4;
  let i = 1;
  while (c & 0x80) {
    if (i >= buf.length) throw framingError("truncated pack object header");
    c = buf[i] ?? 0;
    size += (c & 0x7f) * 2 ** shift; // multiply (not <<) to stay exact past 31 bits
    shift += 7;
    i++;
  }
  return { type, size, headerLen: i };
}

/** Inflate a zlib stream with an output cap (decompression-bomb guard). */
function inflate(
  deflated: Uint8Array,
  cap = DEFAULT_MAX_OBJECT_BYTES,
): Promise<Uint8Array> {
  return inflateCapped(deflated, cap, "deflate");
}

/** Compute the Git object id: SHA-1 of `"<type> <size>\0" + content`. */
export async function gitObjectSha1(
  type: PackObjectType,
  content: Uint8Array,
): Promise<string> {
  const prefix = new TextEncoder().encode(`${type} ${content.length}\0`);
  const full = new Uint8Array(prefix.length + content.length);
  full.set(prefix, 0);
  full.set(content, prefix.length);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", full));
  return toHex(digest, 0, digest.length);
}

/** Raw packed object: a resolved type+data, or an unresolved delta + base ref. */
export type RawPackObject =
  | { type: number; data: Uint8Array }
  | {
      baseRef: { kind: "ofs"; value: number } | { kind: "ref"; value: string };
      data: Uint8Array;
    };

const DEFAULT_MAX_OBJECT_BYTES = 100 * 1024 * 1024;

/**
 * Read the compressed byte window for one packed object via a single Range
 * request. The object runs from its offset to `nextOffset` (exclusive); for the
 * last object `nextOffset` is undefined and the window runs to EOF, from which
 * the 20-byte pack trailer is stripped.
 */
async function readPackWindow(
  fetcher: GitFetcher,
  packName: string,
  offset: number,
  nextOffset: number | undefined,
): Promise<Uint8Array> {
  const isLast = nextOffset === undefined;
  const end = isLast ? offset + LAST_OBJECT_WINDOW : nextOffset - 1;
  const res = await fetcher(`.git/objects/pack/${packName}.pack`, [
    offset,
    end,
  ]);
  if (!res.bytes) throw framingError(`pack body not found: ${packName}.pack`);
  if (!isLast) return res.bytes;
  if (res.bytes.length < PACK_TRAILER)
    throw framingError("pack window shorter than trailer");
  return res.bytes.subarray(0, res.bytes.length - PACK_TRAILER);
}

/** Decode git's base-offset varint (OFS_DELTA) starting at `pos`. */
function readOfsVarint(
  buf: Uint8Array,
  pos: number,
): { value: number; len: number } {
  let c = buf[pos] ?? 0;
  let value = c & 0x7f;
  let i = 1;
  while (c & 0x80) {
    c = buf[pos + i] ?? 0;
    value = (value + 1) * 128 + (c & 0x7f); // (value+1)<<7 | (c&0x7f), kept exact
    i++;
  }
  return { value, len: i };
}

/**
 * Read a single object's raw payload from a packfile with one Range request.
 * Returns `{type,data}` for a plain object (inflated content), or
 * `{baseRef,data}` for a delta object (the base reference plus the still-
 * compressed-then-inflated delta instruction stream). Delta application is the
 * caller's job (see `resolvePacked`). `packName` has no extension.
 */
export async function readPackedRaw(
  fetcher: GitFetcher,
  packName: string,
  idx: ParsedIdx,
  oid: string,
  cfg: { maxObjectBytes?: number } = {},
): Promise<RawPackObject> {
  const hit = idx.byOid(oid);
  if (!hit) throw framingError(`oid ${oid} not present in pack ${packName}`);
  return readPackedRawAt(fetcher, packName, idx, hit.offset, cfg);
}

/** As `readPackedRaw`, but addressing the object by its byte offset in the pack
 * (used to resolve an OFS_DELTA base, which is located by offset, not oid). */
export async function readPackedRawAt(
  fetcher: GitFetcher,
  packName: string,
  idx: ParsedIdx,
  offset: number,
  cfg: { maxObjectBytes?: number } = {},
): Promise<RawPackObject> {
  const maxObjectBytes = cfg.maxObjectBytes ?? DEFAULT_MAX_OBJECT_BYTES;
  const entry = idx.ordered().find((e) => e.offset === offset);
  const nextOffset = entry?.nextOffset;

  const window = await readPackWindow(fetcher, packName, offset, nextOffset);
  const header = parseObjectHeader(window);
  if (header.size > maxObjectBytes) {
    throw framingError(
      `packed object declares ${header.size} bytes, over cap ${maxObjectBytes}`,
    );
  }

  if (header.type === 6) {
    // OFS_DELTA: a base-offset varint, then the deflated delta stream.
    const ofs = readOfsVarint(window, header.headerLen);
    const deltaDeflated = window.subarray(header.headerLen + ofs.len);
    const data = await inflate(deltaDeflated, maxObjectBytes);
    return { baseRef: { kind: "ofs", value: offset - ofs.value }, data };
  }
  if (header.type === 7) {
    // REF_DELTA: a 20-byte base oid, then the deflated delta stream.
    const baseOid = toHex(window, header.headerLen, 20);
    const deltaDeflated = window.subarray(header.headerLen + 20);
    const data = await inflate(deltaDeflated, maxObjectBytes);
    return { baseRef: { kind: "ref", value: baseOid }, data };
  }

  if (!TYPE_NAMES[header.type])
    throw framingError(`unknown pack object type ${header.type}`);
  const data = await inflate(window.subarray(header.headerLen), maxObjectBytes);
  if (data.length !== header.size) {
    throw framingError(
      `inflated size ${data.length} != declared ${header.size}`,
    );
  }
  return { type: header.type, data };
}

/**
 * Read a single non-delta object from a packfile using one HTTP Range request.
 * `packName` is the base name without extension (e.g. `pack-abc123`).
 */
export async function readOneObjectViaRange(
  fetcher: GitFetcher,
  packName: string,
  oid: string,
): Promise<PackReadResult> {
  const idxRes = await fetcher(`.git/objects/pack/${packName}.idx`);
  if (!idxRes.bytes)
    throw framingError(`pack index not found: ${packName}.idx`);

  const entries = parsePackIndex(idxRes.bytes);
  const target = entries.find((e) => e.oid === oid);
  if (!target) throw framingError(`oid ${oid} not present in pack ${packName}`);

  // The object occupies [offset, nextOffset); the next boundary is the smallest
  // offset greater than this one. If none, this is the last object and its data
  // runs to EOF minus the pack trailer.
  let next = Infinity;
  for (const e of entries) {
    if (e.offset > target.offset && e.offset < next) next = e.offset;
  }
  const isLast = next === Infinity;
  const start = target.offset;
  const end = isLast ? start + LAST_OBJECT_WINDOW : next - 1;

  const packRes = await fetcher(`.git/objects/pack/${packName}.pack`, [
    start,
    end,
  ]);
  if (!packRes.bytes)
    throw framingError(`pack body not found: ${packName}.pack`);

  let window = packRes.bytes;
  if (isLast) {
    if (window.length < PACK_TRAILER)
      throw framingError("pack window shorter than trailer");
    window = window.subarray(0, window.length - PACK_TRAILER);
  }

  const header = parseObjectHeader(window);
  if (header.type === 6 || header.type === 7)
    throw deltaUnsupported(header.type);
  const typeName = TYPE_NAMES[header.type];
  if (!typeName) throw framingError(`unknown pack object type ${header.type}`);

  const content = await inflate(window.subarray(header.headerLen));
  if (content.length !== header.size) {
    throw framingError(
      `inflated size ${content.length} != declared ${header.size}`,
    );
  }

  const verified = (await gitObjectSha1(typeName, content)) === oid;
  return { oid, type: typeName, bytes: content, verified };
}
