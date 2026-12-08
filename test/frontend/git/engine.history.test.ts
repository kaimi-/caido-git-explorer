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
  root = await mkdtemp(join(tmpdir(), "gix-hist-"));
  await generateFixtures(root);
  server = await startServer({ root: join(root, "loose") });
  engine = createEngine(serverFetcher(server.url));
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("engine.log", () => {
  it("returns commits newest-first with metadata", async () => {
    const commits = await engine.log("HEAD", 10);
    expect(commits.length).toBe(2);
    expect(commits[0]!.message).toContain("add lib");
    expect(commits[1]!.message).toContain("initial commit");
    expect(commits[0]!.parents).toEqual([commits[1]!.oid]);
    expect(commits[0]!.author.name).toBeTruthy();
  });

  it("is lazy: reads only commit objects, no trees or blobs", async () => {
    server.reset();
    const commits = await engine.log("HEAD", 10);
    const objectFetches = server
      .requests()
      .filter((r) => r.path.includes("/objects/") && r.status === 200);
    // Exactly one loose object per commit — no tree or blob objects pulled.
    expect(objectFetches.length).toBe(commits.length);
  });

  it("honors the depth bound", async () => {
    const commits = await engine.log("HEAD", 1);
    expect(commits.length).toBe(1);
    expect(commits[0]!.message).toContain("add lib");
  });
});
