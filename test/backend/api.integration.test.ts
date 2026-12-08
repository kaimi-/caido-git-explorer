import { mkdtempSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FetchLog } from "shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createBackend, type Emit } from "../../packages/backend/src/api";
import { createCache } from "../../packages/backend/src/cache";
import { createRegistry } from "../../packages/backend/src/repos";
import { createTransport } from "../../packages/backend/src/transport";
import { DEFAULT_LIMITS } from "../../packages/backend/src/util/limits";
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

function makeBackend() {
  const transport = createTransport(fakeSend(), { maxResponseBytes: 50_000_000 });
  const dir = mkdtempSync(join(tmpdir(), "gix-api-"));
  const cache = createCache(openTestDb() as unknown as Db, dir, DEFAULT_LIMITS);
  const registry = createRegistry(transport, cache, DEFAULT_LIMITS);
  const logs: FetchLog[] = [];
  const emit: Emit = ((event: string, payload: unknown) => {
    if (event === "fetch:log") logs.push(payload as FetchLog);
  }) as Emit;
  const backend = createBackend({ registry, emit, limits: { ...DEFAULT_LIMITS } });
  return { backend, logs };
}

function unwrap<T>(r: { kind: string } & Record<string, unknown>): T {
  if (r.kind !== "Ok") throw new Error(String(r.error));
  return r.value as T;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-api-root-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  await Promise.all(servers.map((s) => s.stop()));
});

describe("production RPC API", () => {
  it("fetchGitPath returns base64 matching the fixture bytes and logs the fetch", async () => {
    const s = await serve({ root: join(root, "loose") });
    const { backend, logs } = makeBackend();

    const handle = unwrap<{ repoId: string }>(await backend.connectRepo(s.url));
    const res = unwrap<{ b64: string | null; status: number; cacheHit: boolean }>(
      await backend.fetchGitPath(handle.repoId, ".git/HEAD"),
    );

    const expected = readFileSync(join(root, "loose", ".git", "HEAD"));
    expect(res.status).toBe(200);
    expect(res.cacheHit).toBe(false);
    expect(res.b64).not.toBeNull();
    expect(Buffer.from(res.b64 as string, "base64").equals(expected)).toBe(true);

    // One fetch:log with the documented payload shape.
    expect(logs).toHaveLength(1);
    const log = logs[0]!;
    expect(log.url).toContain("/.git/HEAD");
    expect(log.status).toBe(200);
    expect(log.byteLength).toBe(expected.length);
    expect(log.cacheHit).toBe(false);
    expect(log.fromRange).toBe(false);
    expect(typeof log.durationMs).toBe("number");
    expect(log.path).toBe(".git/HEAD");
  });

  it("serves the second read from cache and logs cacheHit=true", async () => {
    const s = await serve({ root: join(root, "loose") });
    const { backend, logs } = makeBackend();
    const handle = unwrap<{ repoId: string }>(await backend.connectRepo(s.url));

    await backend.fetchGitPath(handle.repoId, ".git/HEAD");
    const n = s.requests().length;
    await backend.fetchGitPath(handle.repoId, ".git/HEAD");

    expect(s.requests().length).toBe(n); // no new server request
    expect(logs).toHaveLength(2);
    expect(logs[1]!.cacheHit).toBe(true);
  });

  it("getConfig/setConfig round-trips a changed limit", async () => {
    const { backend } = makeBackend();
    const before = unwrap<{ maxCacheBytes: number }>(await backend.getConfig());
    const after = unwrap<{ maxCacheBytes: number }>(
      await backend.setConfig({ maxCacheBytes: before.maxCacheBytes + 1 }),
    );
    expect(after.maxCacheBytes).toBe(before.maxCacheBytes + 1);
    // negative/non-finite values are ignored
    const guarded = unwrap<{ concurrency: number }>(
      await backend.setConfig({ concurrency: -5 }),
    );
    expect(guarded.concurrency).toBe(DEFAULT_LIMITS.concurrency);
  });
});
