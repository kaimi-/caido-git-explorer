import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { inflateCapped } from "../../../packages/frontend/src/git/bytes";
import { ResourceLimitError } from "../../../packages/frontend/src/git/limits";

describe("inflateCapped", () => {
  it("inflates a normal stream within the cap", async () => {
    const original = new TextEncoder().encode("hello world".repeat(10));
    const deflated = new Uint8Array(deflateSync(original));
    const out = await inflateCapped(deflated, 1_000);
    expect(out).toEqual(original);
  });

  it("aborts a stream that exceeds the output cap with ResourceLimitError", async () => {
    // A 1 MiB highly-compressible payload deflates tiny but would expand past a
    // small cap — the decompression-bomb case (spec §9).
    const big = new Uint8Array(1024 * 1024).fill(0x41);
    const deflated = new Uint8Array(deflateSync(big));
    expect(deflated.length).toBeLessThan(10_000); // compresses hugely
    await expect(inflateCapped(deflated, 64 * 1024)).rejects.toSatisfy(
      (e: unknown) => e instanceof ResourceLimitError,
    );
  });

  it("reports a corrupt stream as a decode error, not a limit error", async () => {
    const garbage = Uint8Array.from([0x1f, 0x9d, 0x00, 0x11, 0x22, 0x33, 0x44]);
    let thrown: unknown;
    try {
      await inflateCapped(garbage, 1_000);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(ResourceLimitError);
  });
});
