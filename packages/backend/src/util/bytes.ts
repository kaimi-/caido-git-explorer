/**
 * Base64 codec for the RPC boundary. The backend runs on QuickJS/LLRT where
 * `atob`/`btoa` and a Node `Buffer` are not guaranteed, so this is a
 * self-contained pure-JS implementation — no globals, no imports. Bytes cross
 * the JSON RPC boundary as base64 strings; this is the backend half.
 */
const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const DECODE = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < ALPHABET.length; i++) {
    table[ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

export function bytesToB64(bytes: Uint8Array): string {
  let out = "";
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i] ?? 0;
    const hasB1 = i + 1 < n;
    const hasB2 = i + 2 < n;
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;
    out += ALPHABET[b0 >> 2];
    out += ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += hasB1 ? ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
    out += hasB2 ? ALPHABET[b2 & 0x3f] : "=";
  }
  return out;
}

export function b64ToBytes(b64: string): Uint8Array {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < b64.length; i++) {
    const code = b64.charCodeAt(i);
    if (code === 0x3d) break; // '=' padding ends the stream
    const val = code < 128 ? (DECODE[code] ?? -1) : -1;
    if (val < 0) continue; // skip whitespace / line breaks / stray chars
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}
