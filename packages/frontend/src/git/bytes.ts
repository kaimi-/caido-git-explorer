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
