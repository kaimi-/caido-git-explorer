import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createEngine } from "../../../packages/frontend/src/git/engine";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";

function serverFetcher(base: string): GitFetcher {
  return async (path, range) => {
    const headers: Record<string, string> = {};
    if (range) headers["Range"] = `bytes=${range[0]}-${range[1]}`;
    const res = await fetch(`${base}/${path}`, { headers });
    if (res.status === 404 || res.status === 401) {
      return { bytes: undefined, status: res.status, byteLength: 0, cacheHit: false, fromRange: false };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      bytes,
      status: res.status,
      byteLength: bytes.length,
      cacheHit: false,
      fromRange: res.status === 206,
    };
  };
}

let root: string;
let server: FixtureServer;
let engine: ReturnType<typeof createEngine>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-refs-"));
  await generateFixtures(root);
  server = await startServer({ root: join(root, "branches-tags") });
  engine = createEngine(serverFetcher(server.url));
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("engine.listRefs", () => {
  it("lists branches and tags from info/refs, with the current HEAD", async () => {
    const refs = await engine.listRefs();
    expect(refs.branches).toEqual(["feature", "main"]);
    expect(refs.tags).toEqual(["v1.0"]);
    expect(refs.head).toBe("refs/heads/main");
  });
});
