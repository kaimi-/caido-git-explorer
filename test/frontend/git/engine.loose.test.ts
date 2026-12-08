import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import { createEngine } from "../../../packages/frontend/src/git/engine";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";

function looseObjectRequestPath(oid: string): string {
  return `/.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;
}

function serverFetcher(base: string): GitFetcher {
  return async (path, range) => {
    const headers: Record<string, string> = {};
    if (range) headers["Range"] = `bytes=${range[0]}-${range[1]}`;
    const res = await fetch(`${base}/${path}`, { headers });
    if (res.status === 404 || res.status === 401) {
      return { bytes: undefined, status: res.status, byteLength: 0, cacheHit: false, fromRange: false };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { bytes, status: res.status, byteLength: bytes.length, cacheHit: false, fromRange: res.status === 206 };
  };
}

let root: string;
let server: FixtureServer;
let engine: ReturnType<typeof createEngine>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-engine-"));
  await generateFixtures(root);
  server = await startServer({ root: join(root, "loose") });
  engine = createEngine(serverFetcher(server.url));
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("engine over a loose repository", () => {
  it("connect resolves HEAD and reports sha1", async () => {
    const info = await engine.connect();
    expect(info.objectFormat).toBe("sha1");
    expect(info.headRef).toBe("refs/heads/main");
    expect(info.headOid).toMatch(/^[0-9a-f]{40}$/);
  });

  it("reads the working tree of the HEAD commit", async () => {
    const info = await engine.connect();
    const commit = await engine.readCommit(info.headOid!);
    const entries = await engine.readTree(commit.tree);
    const names = entries.map((e) => e.path).sort();
    expect(names).toEqual(["README.md", "assets", "data", "docs", "src"]);
  });

  it("reads a text blob verbatim", async () => {
    const info = await engine.connect();
    const commit = await engine.readCommit(info.headOid!);
    const entries = await engine.readTree(commit.tree);
    const readme = entries.find((e) => e.path === "README.md")!;
    const bytes = await engine.readBlob(readme.oid);
    expect(new TextDecoder().decode(bytes)).toBe(
      "# Fixture repository\n\nExposed .git test target.\n",
    );
  });

  it("reads a binary blob byte-for-byte via a path", async () => {
    const info = await engine.connect();
    const bytes = await engine.readBlob(info.headOid!, "assets/logo.bin");
    expect(bytes.length).toBe(512);
    for (let i = 0; i < 512; i++) expect(bytes[i]).toBe(i % 256);
  });

  it("LAZY: reading a tree fetches only that tree object", async () => {
    const info = await engine.connect();
    const commit = await engine.readCommit(info.headOid!);
    server.reset();
    await engine.readTree(commit.tree);
    const paths = server.requests().map((r) => r.path);
    expect(paths).toEqual([looseObjectRequestPath(commit.tree)]);
  });

  it("LAZY: opening a blob fetches only that blob object", async () => {
    const info = await engine.connect();
    const commit = await engine.readCommit(info.headOid!);
    const entries = await engine.readTree(commit.tree);
    const readme = entries.find((e) => e.path === "README.md")!;
    server.reset();
    await engine.readBlob(readme.oid);
    const paths = server.requests().map((r) => r.path);
    expect(paths).toEqual([looseObjectRequestPath(readme.oid)]);
  });

  it("readGitFile returns raw metadata bytes, or no bytes for a missing file", async () => {
    const head = await engine.readGitFile(".git/HEAD");
    expect(head.status).toBe(200);
    expect(new TextDecoder().decode(head.bytes!)).toMatch(/^ref: refs\/heads\/main/);

    const config = await engine.readGitFile(".git/config");
    expect(new TextDecoder().decode(config.bytes!)).toContain("[core]");

    const missing = await engine.readGitFile(".git/nope");
    expect(missing.bytes).toBeUndefined();
    expect(missing.status).toBe(404);
  });
});
