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
  for (let i = 0; i < len; i++) s += (buf[start + i] ?? 0).toString(16).padStart(2, "0");
  return s;
}

/** An idx entry augmented with the next object's offset (byte-length bound). */
export type OrderedPackEntry = PackIndexEntry & { nextOffset: number | undefined };

/** A parsed v2 pack index with oid lookup and offset ordering. */
export type ParsedIdx = {
  /** The 20-byte pack SHA-1 (hex) recorded in the idx trailer. */
  packChecksum: string;
  /** Locate an object's offset by oid, or null if absent. */
  byOid(oid: string): { offset: number } | null;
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
  if (version !== 2) throw framingError(`unsupported pack index version ${version}`);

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

  let orderedCache: OrderedPackEntry[] | null = null;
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
      return offset === undefined ? null : { offset };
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

/** Inflate a zlib stream (web DecompressionStream, identical in browser/Node). */
async function inflate(deflated: Uint8Array): Promise<Uint8Array> {
  const body = new Response(deflated).body;
  if (!body) throw framingError("cannot create inflate stream");
  const out = await new Response(
    body.pipeThrough(new DecompressionStream("deflate")),
  ).arrayBuffer();
  return new Uint8Array(out);
}

/** Compute the Git object id: SHA-1 of `"<type> <size>\0" + content`. */
async function gitObjectSha1(type: PackObjectType, content: Uint8Array): Promise<string> {
  const prefix = new TextEncoder().encode(`${type} ${content.length}\0`);
  const full = new Uint8Array(prefix.length + content.length);
  full.set(prefix, 0);
  full.set(content, prefix.length);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", full));
  return toHex(digest, 0, digest.length);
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
  if (!idxRes.bytes) throw framingError(`pack index not found: ${packName}.idx`);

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

  const packRes = await fetcher(`.git/objects/pack/${packName}.pack`, [start, end]);
  if (!packRes.bytes) throw framingError(`pack body not found: ${packName}.pack`);

  let window = packRes.bytes;
  if (isLast) {
    if (window.length < PACK_TRAILER) throw framingError("pack window shorter than trailer");
    window = window.subarray(0, window.length - PACK_TRAILER);
  }

  const header = parseObjectHeader(window);
  if (header.type === 6 || header.type === 7) throw deltaUnsupported(header.type);
  const typeName = TYPE_NAMES[header.type];
  if (!typeName) throw framingError(`unknown pack object type ${header.type}`);

  const content = await inflate(window.subarray(header.headerLen));
  if (content.length !== header.size) {
    throw framingError(`inflated size ${content.length} != declared ${header.size}`);
  }

  const verified = (await gitObjectSha1(typeName, content)) === oid;
  return { oid, type: typeName, bytes: content, verified };
}
