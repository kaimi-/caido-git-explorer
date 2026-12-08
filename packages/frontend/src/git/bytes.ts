/**
 * Base64 <-> bytes codec that works in both the browser (plugin runtime) and
 * Node (tests), with no dependency on `Buffer`. Raw Git bytes cross the Caido
 * RPC boundary as base64 strings because that channel is JSON-serialized.
 */
import { DecodeError, ResourceLimitError } from "./limits";

const CHUNK = 0x8000;

/**
 * Inflate a compressed stream incrementally, aborting once the output would
 * exceed `maxOut` bytes — the decompression-bomb guard (spec §9). Output is read
 * chunk-by-chunk and counted as it arrives, so a stream that would expand past
 * the cap is cancelled before the full buffer is ever allocated. A malformed
 * stream throws a DecodeError; the cap throws a ResourceLimitError.
 *
 * `format` is "deflate" (zlib-wrapped, for git loose/pack objects) or
 * "deflate-raw". Uses the web-standard DecompressionStream, identical in the
 * Caido Chromium frontend and the Node test runtime.
 */
export async function inflateCapped(
  deflated: Uint8Array,
  maxOut: number,
  format: "deflate" | "deflate-raw" = "deflate",
): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  // Push the (bounded) compressed input without awaiting, so reads can drain
  // output concurrently and backpressure never deadlocks a large expansion.
  // Write/close rejections (e.g. after the reader cancels) surface via the
  // reader; swallow them here so they are not unhandled.
  void (async () => {
    try {
      await writer.write(deflated);
      await writer.close();
    } catch {
      /* surfaced via the reader */
    }
  })();

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxOut) {
        await reader.cancel();
        throw new ResourceLimitError(`inflated output exceeds ${maxOut} bytes`);
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof ResourceLimitError) throw e;
    throw new DecodeError(
      e instanceof Error ? e.message : "invalid compressed data",
    );
  }

  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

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
    const hex = Array.from(slice, (b) => b.toString(16).padStart(2, "0")).join(
      " ",
    );
    const ascii = Array.from(slice, (b) =>
      b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".",
    ).join("");
    rows.push({ offset: i.toString(16).padStart(8, "0"), hex, ascii });
  }
  return rows;
}
