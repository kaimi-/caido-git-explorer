import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import { createEngine } from "../../../packages/frontend/src/git/engine";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";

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
let dir: string;
let server: FixtureServer;
let engine: ReturnType<typeof createEngine>;
let headOid: string;
let rootTree: string;
let srcTree: string;
let readmeBlob: string;

const rev = (args: string[]) => execFileSync("git", ["-C", dir, ...args]).toString().trim();
const packReqs = () => server.requests().filter((q) => q.path.endsWith(".pack"));

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-lazypack-"));
  await generateFixtures(root);
  dir = join(root, "packed");
  server = await startServer({ root: dir, range: true });
  engine = createEngine(serverFetcher(server.url));
  headOid = rev(["rev-parse", "HEAD"]);
  rootTree = rev(["rev-parse", "HEAD^{tree}"]);
  srcTree = rev(["rev-parse", "HEAD:src"]);
  readmeBlob = rev(["rev-parse", "HEAD:README.md"]);
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("lazy loading on a packed repo", () => {
  it("connect() fetches no packfile bytes, no trees, no blobs", async () => {
    server.reset();
    await engine.connect();
    expect(packReqs(), "connect must not touch the packfile").toHaveLength(0);
    // Nothing under objects/<xx>/ either (no object reads at all).
    const objReads = server.requests().filter((q) => /objects\/[0-9a-f]{2}\//.test(q.path));
    expect(objReads).toHaveLength(0);
  });

  it("reading the HEAD commit fetches only that commit's pack slice", async () => {
    server.reset();
    await engine.readCommit(headOid);
    // Exactly one pack slice (the commit object); idx is fetched once and cached.
    expect(packReqs()).toHaveLength(1);
    for (const q of packReqs()) expect(q.range).toBeDefined();
  });

  it("reading HEAD commit + root tree reads two objects, not history", async () => {
    server.reset();
    const commit = await engine.readCommit(headOid);
    await engine.readTree(commit.tree);
    // One slice for the commit, one for the root tree — the parent commit is
    // never fetched, so switching to a ref does not walk history.
    expect(packReqs()).toHaveLength(2);
  });

  it("expanding one directory fetches only that subtree's object", async () => {
    await engine.readTree(rootTree); // ensure root is loaded/cached
    server.reset();
    await engine.readTree(srcTree);
    expect(packReqs()).toHaveLength(1);
  });

  it("opening one file fetches only that blob's slice", async () => {
    server.reset();
    const bytes = await engine.readBlob(readmeBlob);
    const expected = new Uint8Array(execFileSync("git", ["-C", dir, "cat-file", "blob", readmeBlob]));
    expect(bytes).toEqual(expected);
    expect(packReqs()).toHaveLength(1);
  });

  it("never issues a whole-pack GET across the whole session", () => {
    const fullPackGets = server.requests().filter((q) => q.path.endsWith(".pack") && !q.range);
    expect(fullPackGets).toHaveLength(0);
  });
});
