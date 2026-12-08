import { describe, expect, it } from "vitest";

import { b64ToBytes, bytesToB64 } from "../../../packages/frontend/src/git/bytes";

describe("base64 codec", () => {
  it("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array(1000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) % 256;
    expect(Array.from(b64ToBytes(bytesToB64(bytes)))).toEqual(Array.from(bytes));
  });

  it("round-trips an empty array", () => {
    expect(bytesToB64(new Uint8Array(0))).toBe("");
    expect(b64ToBytes("")).toEqual(new Uint8Array(0));
  });

  it("preserves the non-UTF8 byte 0x85", () => {
    const bytes = new Uint8Array([0x00, 0x85, 0xff, 0x0a]);
    expect(Array.from(b64ToBytes(bytesToB64(bytes)))).toEqual([0x00, 0x85, 0xff, 0x0a]);
  });
});
