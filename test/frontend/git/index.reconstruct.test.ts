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

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-idx-rec-"));
  await generateFixtures(root);
  dir = join(root, "index-only");
  server = await startServer({ root: dir });
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("engine.readIndexEntries on index-only (commits/trees deleted)", () => {
  it("lists every staged file with its blob oid, matching git ls-files", async () => {
    const engine = createEngine(serverFetcher(server.url));
    const entries = await engine.readIndexEntries();

    // Oracle: `git ls-files --stage` → "<mode> <oid> <stage>\t<path>".
    // core.quotePath=false keeps non-ASCII paths as raw UTF-8 (not \ooo-quoted).
    const oracle = new Map<string, string>();
    const out = execFileSync("git", [
      "-C",
      dir,
      "-c",
      "core.quotePath=false",
      "ls-files",
      "--stage",
    ]).toString();
    for (const line of out.split("\n")) {
      const m = /^\d+ ([0-9a-f]{40}) \d+\t(.+)$/.exec(line);
      if (m) oracle.set(m[2]!, m[1]!);
    }
    expect(oracle.size).toBeGreaterThan(0);

    const got = new Map(entries.map((e) => [e.path, e.oid]));
    expect(got).toEqual(oracle);
  });

  it("the referenced blobs are still fetchable (open a reconstructed file)", async () => {
    const engine = createEngine(serverFetcher(server.url));
    const entries = await engine.readIndexEntries();
    const readme = entries.find((e) => e.path === "README.md")!;
    const bytes = await engine.readBlob(readme.oid);
    const expected = new Uint8Array(execFileSync("git", ["-C", dir, "cat-file", "blob", readme.oid]));
    expect(bytes).toEqual(expected);
  });
});
