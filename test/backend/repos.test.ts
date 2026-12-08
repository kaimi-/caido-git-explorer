import { mkdtempSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createCache } from "../../packages/backend/src/cache";
import { createRegistry } from "../../packages/backend/src/repos";
import { createTransport } from "../../packages/backend/src/transport";
import { fakeSend } from "../fixtures/fakeSend";
import { generateFixtures } from "../fixtures/generate";
import { startServer, type FixtureServer } from "../fixtures/server";
import { openTestDb } from "../fixtures/sqlite";

let root: string;
const servers: FixtureServer[] = [];

type Db = Parameters<typeof createCache>[0];

async function serve(opts: Parameters<typeof startServer>[0]): Promise<FixtureServer> {
  const s = await startServer(opts);
  servers.push(s);
  return s;
}

function makeRegistry(concurrency = 6) {
  const transport = createTransport(fakeSend(), { maxResponseBytes: 50_000_000 });
  const dir = mkdtempSync(join(tmpdir(), "gix-reg-"));
  const cache = createCache(openTestDb() as unknown as Db, dir, {
    inlineThreshold: 1024,
    maxCacheBytes: 100_000_000,
  });
  return createRegistry(transport, cache, { concurrency });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-reg-root-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  await Promise.all(servers.map((s) => s.stop()));
});

const HEAD = ".git/HEAD";
const dec = (b: Uint8Array | undefined) => new TextDecoder().decode(b ?? new Uint8Array(0));

describe("repo registry", () => {
  it("serves from cache on the second fetch (no new server request)", async () => {
    const s = await serve({ root: join(root, "loose") });
    const reg = makeRegistry();
    const h = await reg.connect(s.url);

    const r1 = await reg.fetchGitPath(h.repoId, HEAD);
    expect(r1.cacheHit).toBe(false);
    expect(dec(r1.bytes)).toMatch(/^ref:/);
    const n1 = s.requests().length;

    const r2 = await reg.fetchGitPath(h.repoId, HEAD);
    expect(r2.cacheHit).toBe(true);
    expect(dec(r2.bytes)).toMatch(/^ref:/);
    expect(s.requests().length).toBe(n1); // no additional server request
  });

  it("deduplicates concurrent identical fetches into one server request", async () => {
    const s = await serve({ root: join(root, "loose") });
    const reg = makeRegistry();
    const h = await reg.connect(s.url);

    const [a, b] = await Promise.all([
      reg.fetchGitPath(h.repoId, HEAD),
      reg.fetchGitPath(h.repoId, HEAD),
    ]);
    expect(dec(a.bytes)).toMatch(/^ref:/);
    expect(dec(b.bytes)).toMatch(/^ref:/);
    expect(s.requests().filter((x) => x.path === "/.git/HEAD").length).toBe(1);
  });

  it("isolates cache by auth context (different auth -> different repoId)", async () => {
    const s = await serve({ root: join(root, "loose") });
    const reg = makeRegistry();
    const h1 = await reg.connect(s.url, { headers: { authorization: "Bearer one" } });
    const h2 = await reg.connect(s.url, { headers: { authorization: "Bearer two" } });
    expect(h1.repoId).not.toBe(h2.repoId);

    await reg.fetchGitPath(h1.repoId, HEAD);
    const s1 = await reg.stats(h1.repoId);
    const s2 = await reg.stats(h2.repoId);
    expect(s1.count).toBe(1);
    expect(s2.count).toBe(0); // no leak into the other auth namespace
  });

  it("cancels a slow in-flight fetch on disconnect", async () => {
    const s = await serve({ root: join(root, "loose"), delayMs: 2000 });
    const reg = makeRegistry();
    const h = await reg.connect(s.url);

    const pending = reg.fetchGitPath(h.repoId, HEAD);
    reg.disconnect(h.repoId);
    await expect(pending).rejects.toThrow(/cancel/i);
  });
});
