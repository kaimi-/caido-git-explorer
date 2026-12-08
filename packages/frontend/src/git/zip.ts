/**
 * A minimal, dependency-free ZIP writer for export (spec §8). Each entry is
 * DEFLATE-compressed with the platform `CompressionStream('deflate-raw')` (or
 * stored when compression doesn't help), CRC-32'd, and assembled into a
 * standard ZIP container (local headers + central directory + EOCD). Runs in
 * the Caido Chromium frontend and in Node for tests; no third-party code.
 */
export type ZipEntry = { path: string; bytes: Uint8Array };

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes).body!.pipeThrough(
    new CompressionStream("deflate-raw"),
  );
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function u16(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff];
}
function u32(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}

type Prepared = {
  nameBytes: Uint8Array;
  method: number;
  crc: number;
  compSize: number;
  uncompSize: number;
  data: Uint8Array;
  offset: number;
};

export async function createZip(entries: ZipEntry[]): Promise<Uint8Array> {
  const UTF8_FLAG = 0x0800;
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const push = (parts: (number[] | Uint8Array)[]): void => {
    for (const p of parts) {
      const u8 = p instanceof Uint8Array ? p : Uint8Array.from(p);
      chunks.push(u8);
      offset += u8.length;
    }
  };

  const prepared: Prepared[] = [];
  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.path);
    const crc = crc32(entry.bytes);
    const deflated = await deflateRaw(entry.bytes);
    const useDeflate = deflated.length < entry.bytes.length;
    const method = useDeflate ? 8 : 0;
    const data = useDeflate ? deflated : entry.bytes;

    const localOffset = offset;
    push([
      u32(0x04034b50), // local file header signature
      u16(20), // version needed
      u16(UTF8_FLAG), // general purpose flags (UTF-8 names)
      u16(method),
      u16(0), // mod time
      u16(0), // mod date
      u32(crc),
      u32(data.length), // compressed size
      u32(entry.bytes.length), // uncompressed size
      u16(nameBytes.length),
      u16(0), // extra length
      nameBytes,
      data,
    ]);

    prepared.push({
      nameBytes,
      method,
      crc,
      compSize: data.length,
      uncompSize: entry.bytes.length,
      data,
      offset: localOffset,
    });
  }

  const centralStart = offset;
  for (const p of prepared) {
    push([
      u32(0x02014b50), // central directory header signature
      u16(20), // version made by
      u16(20), // version needed
      u16(UTF8_FLAG),
      u16(p.method),
      u16(0),
      u16(0),
      u32(p.crc),
      u32(p.compSize),
      u32(p.uncompSize),
      u16(p.nameBytes.length),
      u16(0), // extra
      u16(0), // comment
      u16(0), // disk number start
      u16(0), // internal attrs
      u32(0), // external attrs
      u32(p.offset),
      p.nameBytes,
    ]);
  }
  const centralSize = offset - centralStart;

  push([
    u32(0x06054b50), // end of central directory signature
    u16(0), // this disk
    u16(0), // disk with central dir
    u16(prepared.length), // entries on this disk
    u16(prepared.length), // total entries
    u32(centralSize),
    u32(centralStart),
    u16(0), // comment length
  ]);

  const out = new Uint8Array(offset);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
