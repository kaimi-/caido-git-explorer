import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { createCache } from "../../packages/backend/src/cache";
import { openTestDb } from "../fixtures/sqlite";

type Cache = ReturnType<typeof createCache>;
type Db = Parameters<typeof createCache>[0];

function bytes(n: number, fill = 0x41): Uint8Array {
  const b = new Uint8Array(n);
  b.fill(fill);
  return b;
}

let dataDir: string;

function makeCache(cfg: { inlineThreshold: number; maxCacheBytes: number }): Cache {
  dataDir = mkdtempSync(join(tmpdir(), "gix-cache-"));
  return createCache(openTestDb() as unknown as Db, dataDir, cfg);
}

describe("object cache", () => {
  it("round-trips bytes through put/get", async () => {
    const cache = makeCache({ inlineThreshold: 1024, maxCacheBytes: 1_000_000 });
    const payload = Uint8Array.from([0x00, 0x7f, 0x80, 0xff, 0x10]);
    await cache.put("repo1", ".git/HEAD", payload, "head");
    const got = await cache.get("repo1", ".git/HEAD");
    expect(got).toBeDefined();
    expect(Array.from(got!)).toEqual(Array.from(payload));
    expect(await cache.get("repo1", "missing")).toBeUndefined();
  });

  it("stores a large value as a file and a small one inline", async () => {
    const cache = makeCache({ inlineThreshold: 100, maxCacheBytes: 1_000_000 });
    await cache.put("repo1", "small", bytes(10), "blob");
    await cache.put("repo1", "big", bytes(500), "blob");
    // the big value round-trips...
    expect((await cache.get("repo1", "big"))!.length).toBe(500);
    // ...and left exactly one file on disk (the large one).
    expect(readdirSync(dataDir).length).toBe(1);
  });

  it("evicts the least-recently-used entry when over the byte cap", async () => {
    const cache = makeCache({ inlineThreshold: 1_000_000, maxCacheBytes: 25 });
    await cache.put("r", "A", bytes(10), "blob");
    await cache.put("r", "B", bytes(10), "blob");
    await cache.get("r", "A"); // touch A, so B is now least-recently-used
    await cache.put("r", "C", bytes(10), "blob"); // total 30 > 25 -> evict B
    expect(await cache.get("r", "B")).toBeUndefined();
    expect(await cache.get("r", "A")).toBeDefined();
    expect(await cache.get("r", "C")).toBeDefined();
  });

  it("clear(repoId) removes only that repo", async () => {
    const cache = makeCache({ inlineThreshold: 1024, maxCacheBytes: 1_000_000 });
    await cache.put("r1", "k", bytes(5), "blob");
    await cache.put("r2", "k", bytes(5), "blob");
    await cache.clear("r1");
    expect(await cache.get("r1", "k")).toBeUndefined();
    expect(await cache.get("r2", "k")).toBeDefined();
  });

  it("reports stats per repo", async () => {
    const cache = makeCache({ inlineThreshold: 1024, maxCacheBytes: 1_000_000 });
    await cache.put("r1", "a", bytes(10), "blob");
    await cache.put("r1", "b", bytes(20), "blob");
    const s = await cache.stats("r1");
    expect(s.count).toBe(2);
    expect(s.bytes).toBe(30);
    expect(s.maxBytes).toBe(1_000_000);
  });
});
