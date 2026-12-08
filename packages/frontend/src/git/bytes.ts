/**
 * Base64 <-> bytes codec that works in both the browser (plugin runtime) and
 * Node (tests), with no dependency on `Buffer`. Raw Git bytes cross the Caido
 * RPC boundary as base64 strings because that channel is JSON-serialized.
 */

const CHUNK = 0x8000;

export function bytesToB64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const SNIFF = 8000;

/**
 * Decide whether a blob is binary, so the viewer never tries to show arbitrary
 * bytes as text. A NUL byte in the first 8 KiB marks binary (git's own rule);
 * otherwise the prefix must decode as strict UTF-8, or it is binary.
 */
export function isBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, SNIFF);
  for (let i = 0; i < n; i++) {
    if (bytes[i] === 0) return true;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, n));
    return false;
  } catch {
    return true;
  }
}

/** Decode bytes as UTF-8 (lenient: invalid sequences become U+FFFD). */
export function decodeText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

export type HexRow = { offset: string; hex: string; ascii: string };

/** Split bytes into hex-dump rows (offset, space-joined hex, printable ascii). */
export function hexRows(bytes: Uint8Array, perRow = 16): HexRow[] {
  const rows: HexRow[] = [];
  for (let i = 0; i < bytes.length; i += perRow) {
    const slice = bytes.subarray(i, i + perRow);
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = Array.from(slice, (b) =>
      b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".",
    ).join("");
    rows.push({ offset: i.toString(16).padStart(8, "0"), hex, ascii });
  }
  return rows;
}
