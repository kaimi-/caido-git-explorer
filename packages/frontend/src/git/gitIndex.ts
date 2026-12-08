/**
 * A direct parser for the git index (`.git/index`, `DIRC` v2/v3). We parse it
 * ourselves rather than go through a library walker: it is a small, stable
 * binary format, and a direct parser gives us each path's blob oid with its
 * real UTF-8 bytes (non-ASCII filenames intact) and never trips over index
 * extensions. Used to reconstruct a working tree when no commit is resolvable
 * (spec: index-based reconstruction; Review Focus — non-ASCII filenames).
 */
export type GitIndexEntry = { path: string; oid: string; mode: string };

function toHex(buf: Uint8Array, start: number, len: number): string {
  let s = "";
  for (let i = 0; i < len; i++)
    s += (buf[start + i] ?? 0).toString(16).padStart(2, "0");
  return s;
}

/** Parse the staged entries of a git index. Throws on a non-index or an
 * unsupported version (v4 path-compression is not handled). */
export function parseGitIndex(bytes: Uint8Array): GitIndexEntry[] {
  if (bytes.length < 12) throw new Error("git index too short");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (magic !== "DIRC")
    throw new Error("not a git index (missing DIRC signature)");
  const version = dv.getUint32(4);
  if (version < 2 || version > 3) {
    throw new Error(`unsupported git index version ${version}`);
  }
  const count = dv.getUint32(8);

  const entries: GitIndexEntry[] = [];
  const decoder = new TextDecoder();
  let p = 12;
  for (let i = 0; i < count; i++) {
    const start = p;
    // Layout to the name: ctime(8) mtime(8) dev(4) ino(4) mode(4) uid(4)
    // gid(4) size(4) sha1(20) flags(2) = 62 bytes.
    const mode = dv.getUint32(start + 24);
    const oid = toHex(bytes, start + 40, 20);
    const flags = dv.getUint16(start + 60);
    let q = start + 62;
    if (version >= 3 && flags & 0x4000) q += 2; // extended flags
    const nameLen = flags & 0x0fff;
    let name: string;
    if (nameLen < 0x0fff) {
      name = decoder.decode(bytes.subarray(q, q + nameLen));
      q += nameLen;
    } else {
      let e = q;
      while (e < bytes.length && bytes[e] !== 0) e++;
      name = decoder.decode(bytes.subarray(q, e));
      q = e;
    }
    entries.push({ path: name, oid, mode: mode.toString(8) });
    // Entries are NUL-padded so the next starts on an 8-byte boundary, with at
    // least one padding NUL.
    const entryLen = q - start;
    p = start + ((entryLen + 8) & ~7);
  }
  return entries;
}
