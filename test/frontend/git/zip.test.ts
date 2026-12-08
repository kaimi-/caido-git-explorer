import { crc32, inflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { createZip, type ZipEntry } from "../../../packages/frontend/src/git/zip";

/** Minimal ZIP reader for the test: walks the central directory and returns the
 * decompressed bytes of each entry, verifying the stored CRC. */
function readZip(buf: Uint8Array): Record<string, Uint8Array> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // End of Central Directory record (no comment): signature 0x06054b50.
  let eocd = buf.length - 22;
  while (eocd >= 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("no EOCD");
  const total = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true); // central dir offset
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < total; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("bad central header");
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const relOff = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    // Local header at relOff: 30 bytes + name + extra, then data.
    const lnameLen = dv.getUint16(relOff + 26, true);
    const lextraLen = dv.getUint16(relOff + 28, true);
    const dataStart = relOff + 30 + lnameLen + lextraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? comp : new Uint8Array(inflateRawSync(comp));
    if (crc32(Buffer.from(data)) !== crc) throw new Error(`crc mismatch for ${name}`);
    out[name] = data;
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const enc = (s: string) => new TextEncoder().encode(s);

describe("createZip", () => {
  it("round-trips text, binary, nested and unicode-named entries", async () => {
    const binary = new Uint8Array(512);
    for (let i = 0; i < binary.length; i++) binary[i] = i % 256;
    const entries: ZipEntry[] = [
      { path: "README.md", bytes: enc("# hello\n".repeat(50)) }, // compressible
      { path: "a.txt", bytes: enc("a") }, // tiny -> stored
      { path: "dir/sub/logo.bin", bytes: binary },
      { path: "docs/café/☕.txt", bytes: enc("café ☕") },
    ];
    const zip = await createZip(entries);

    expect(zip[0]).toBe(0x50); // 'P'
    expect(zip[1]).toBe(0x4b); // 'K'

    const read = readZip(zip);
    expect(Object.keys(read).sort()).toEqual(
      ["README.md", "a.txt", "dir/sub/logo.bin", "docs/café/☕.txt"].sort(),
    );
    expect(new TextDecoder().decode(read["README.md"]!)).toBe("# hello\n".repeat(50));
    expect(read["dir/sub/logo.bin"]!).toEqual(binary);
    expect(new TextDecoder().decode(read["docs/café/☕.txt"]!)).toBe("café ☕");
  });

  it("produces a valid empty archive", async () => {
    const zip = await createZip([]);
    expect(readZip(zip)).toEqual({});
  });

  it("actually compresses a highly compressible entry", async () => {
    const big = enc("x".repeat(100_000));
    const zip = await createZip([{ path: "big.txt", bytes: big }]);
    expect(zip.length).toBeLessThan(big.length / 2);
  });
});
