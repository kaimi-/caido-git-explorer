import { Buffer } from "node:buffer";

import { describe, expect, it } from "vitest";

import { b64ToBytes, bytesToB64 } from "../../packages/backend/src/util/bytes";

describe("backend base64 codec (pure JS, QuickJS-safe)", () => {
  const cases: [string, Uint8Array][] = [
    ["empty", new Uint8Array(0)],
    ["one byte", Uint8Array.from([0x41])],
    ["two bytes", Uint8Array.from([0x41, 0x42])],
    ["three bytes", Uint8Array.from([0x41, 0x42, 0x43])],
    ["high bytes", Uint8Array.from([0x00, 0x80, 0xff, 0x0a, 0x7f])],
  ];

  it.each(cases)("encodes %s to match Node's base64", (_name, bytes) => {
    expect(bytesToB64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });

  it("round-trips every byte value 0..255", () => {
    const all = new Uint8Array(256);
    for (let i = 0; i < 256; i++) all[i] = i;
    expect(Array.from(b64ToBytes(bytesToB64(all)))).toEqual(Array.from(all));
  });

  it("decodes a known base64 string to bytes", () => {
    // "GIT\0" plus 0xFF — exercises a NUL and a high byte.
    expect(Array.from(b64ToBytes("R0lUAP8="))).toEqual([0x47, 0x49, 0x54, 0x00, 0xff]);
  });

  it("ignores embedded whitespace/newlines when decoding", () => {
    const b64 = bytesToB64(Uint8Array.from([1, 2, 3, 4, 5]));
    const withWs = b64.slice(0, 4) + "\n  " + b64.slice(4);
    expect(Array.from(b64ToBytes(withWs))).toEqual([1, 2, 3, 4, 5]);
  });
});
