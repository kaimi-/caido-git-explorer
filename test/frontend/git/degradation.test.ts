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
    if (res.status >= 400) {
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
const servers: FixtureServer[] = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-degrade-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  for (const s of servers) await s.stop();
});

async function engineFor(name: string) {
  const s = await startServer({ root: join(root, name) });
  servers.push(s);
  return { engine: createEngine(serverFetcher(s.url)), dir: join(root, name) };
}

describe("graceful degradation for incomplete repositories", () => {
  it("no-head: HEAD unavailable, but refs are still discovered", async () => {
    const { engine } = await engineFor("no-head");
    const info = await engine.connect();
    expect(info.headOid).toBeUndefined(); // HEAD file is gone
    const refs = await engine.listRefs();
    expect(refs.branches).toContain("main"); // found by probing
  });

  it("detached: HEAD is a raw oid and the tree is browseable", async () => {
    const { engine, dir } = await engineFor("detached");
    const info = await engine.connect();
    const expected = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"]).toString().trim();
    expect(info.headOid).toBe(expected);
    const commit = await engine.readCommit(info.headOid!);
    const entries = await engine.readTree(commit.tree);
    expect(entries.some((e) => e.path === "README.md")).toBe(true);
  });

  it("sha256: objectFormat detected and reported, no crash", async () => {
    const { engine } = await engineFor("sha256");
    const info = await engine.connect();
    expect(info.objectFormat).toBe("sha256");
  });

  it("partial: a missing object is unavailable, the rest still resolves", async () => {
    // Serve `loose` but 404 one specific blob to simulate a partial repo.
    const dir = join(root, "loose");
    const blocked = execFileSync("git", ["-C", dir, "rev-parse", "HEAD:README.md"]).toString().trim();
    const base = await startServer({ root: dir });
    servers.push(base);
    const blockingFetcher: GitFetcher = async (path, range) => {
      if (path.includes(`${blocked.slice(0, 2)}/${blocked.slice(2)}`)) {
        return { bytes: undefined, status: 404, byteLength: 0, cacheHit: false, fromRange: false };
      }
      return serverFetcher(base.url)(path, range);
    };
    const engine = createEngine(blockingFetcher);
    const info = await engine.connect();
    const commit = await engine.readCommit(info.headOid!);
    const entries = await engine.readTree(commit.tree);

    // The blocked README blob is unavailable...
    const readme = entries.find((e) => e.path === "README.md")!;
    await expect(engine.readBlob(readme.oid)).rejects.toBeTruthy();
    // ...but another file (in the src subtree) still reads fine.
    const srcEntry = entries.find((e) => e.path === "src" && e.type === "tree")!;
    const srcEntries = await engine.readTree(srcEntry.oid);
    const file = srcEntries.find((e) => e.type === "blob")!;
    const bytes = await engine.readBlob(file.oid);
    expect(bytes.length).toBeGreaterThan(0);
  });
});
