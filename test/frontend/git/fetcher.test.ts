import { describe, expect, it } from "vitest";

import { bytesToB64 } from "../../../packages/frontend/src/git/bytes";
import { rpcFetcher } from "../../../packages/frontend/src/git/fetcher";

describe("rpcFetcher", () => {
  it("decodes b64 to bytes and passes through metadata", async () => {
    const payload = new Uint8Array([1, 2, 3, 0x85]);
    const fetcher = rpcFetcher(async (path, range) => {
      expect(path).toBe(".git/HEAD");
      expect(range).toEqual([0, 3]);
      return {
        b64: bytesToB64(payload),
        status: 206,
        byteLength: 4,
        cacheHit: true,
        fromRange: true,
      };
    });
    const r = await fetcher(".git/HEAD", [0, 3]);
    expect(Array.from(r.bytes!)).toEqual([1, 2, 3, 0x85]);
    expect(r.status).toBe(206);
    expect(r.cacheHit).toBe(true);
    expect(r.fromRange).toBe(true);
  });

  it("maps a missing body to undefined bytes", async () => {
    // JSON over the RPC boundary drops undefined fields: no `b64` key at all.
    const fetcher = rpcFetcher(async () => ({
      status: 404,
      byteLength: 0,
      cacheHit: false,
      fromRange: false,
    }));
    const r = await fetcher("objects/ab/cd");
    expect(r.bytes).toBeUndefined();
    expect(r.status).toBe(404);
  });
});
