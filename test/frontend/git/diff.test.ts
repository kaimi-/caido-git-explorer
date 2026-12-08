import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import { createEngine } from "../../../packages/frontend/src/git/engine";
import { computeDiff } from "../../../packages/frontend/src/git/diffModel";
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
    return { bytes, status: res.status, byteLength: bytes.length, cacheHit: false, fromRange: res.status === 206 };
  };
}

let root: string;
const servers: FixtureServer[] = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-diff-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  for (const s of servers) await s.stop();
});

async function engineFor(name: string) {
  const s = await startServer({ root: join(root, name) });
  servers.push(s);
  return createEngine(serverFetcher(s.url));
}

describe("file history + revision diff", () => {
  it("lists the commits that touched a path (path-filtered, bounded)", async () => {
    const engine = await engineFor("delta");
    const hist = await engine.fileHistory("HEAD", "big.txt", 20);
    // base commit + 6 edits all touch big.txt.
    expect(hist.length).toBe(7);
    // Bounded by depth (isomorphic-git returns depth+1 at the walk boundary;
    // what matters is that a small depth does not walk the whole history).
    const two = await engine.fileHistory("HEAD", "big.txt", 2);
    expect(two.length).toBeGreaterThanOrEqual(2);
    expect(two.length).toBeLessThan(hist.length);
  });

  it("diffs two text revisions of a file, showing added lines", async () => {
    const engine = await engineFor("delta");
    const hist = await engine.fileHistory("HEAD", "big.txt", 20);
    const head = hist[0]!.oid;
    const parent = hist[1]!.oid;
    const a = await engine.readBlob(parent, "big.txt");
    const b = await engine.readBlob(head, "big.txt");
    const result = computeDiff(a, b);
    expect(result.binary).toBe(false);
    if (!result.binary) {
      // The newest edit prepends a "revision N header" and appends a tail line.
      const added = result.rows.filter((r) => r.type === "add").map((r) => r.text);
      expect(added.some((t) => /^revision \d+ header$/.test(t))).toBe(true);
      expect(added.some((t) => /^appended tail for revision \d+$/.test(t))).toBe(true);
    }
  });

  it("reports binary revisions as binary rather than decoding garbage", () => {
    const a = Uint8Array.from([0x89, 0x50, 0x00, 0x01, 0x02]);
    const b = Uint8Array.from([0x89, 0x50, 0x00, 0x03, 0x04]);
    expect(computeDiff(a, b)).toEqual({ binary: true });
  });
});
