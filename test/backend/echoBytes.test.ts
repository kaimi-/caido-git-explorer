import { describe, expect, it } from "vitest";

import { echoBytes } from "../../packages/backend/src/api";
import { b64ToBytes, bytesToB64 } from "../../packages/backend/src/util/bytes";

// echoBytes proves bytes survive the JSON RPC boundary: decode b64 -> bytes ->
// re-encode. The live Diagnostics panel calls it to confirm binary integrity
// through the real Caido RPC; here we prove the backend half in isolation.
const fakeSdk = {} as never;

describe("echoBytes", () => {
  it("round-trips arbitrary binary bytes", () => {
    const bytes = Uint8Array.from([0x00, 0x1f, 0x80, 0xff, 0x0a, 0x42]);
    const result = echoBytes(fakeSdk, bytesToB64(bytes));
    expect(result.kind).toBe("Ok");
    if (result.kind !== "Ok") throw new Error("expected Ok");
    expect(Array.from(b64ToBytes(result.value))).toEqual(Array.from(bytes));
  });

  it("round-trips an empty payload", () => {
    const result = echoBytes(fakeSdk, "");
    expect(result.kind).toBe("Ok");
    if (result.kind !== "Ok") throw new Error("expected Ok");
    expect(result.value).toBe("");
  });
});
