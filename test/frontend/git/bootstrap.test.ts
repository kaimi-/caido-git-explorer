import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import { createEngine } from "../../../packages/frontend/src/git/engine";
import { bootstrapRefs } from "../../../packages/frontend/src/git/discovery";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";

function serverFetcher(base: string): GitFetcher {
  return async (path) => {
    const res = await fetch(`${base}/${path}`);
    if (res.status === 404) {
      return { bytes: undefined, status: 404, byteLength: 0, cacheHit: false, fromRange: false };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { bytes, status: res.status, byteLength: bytes.length, cacheHit: false, fromRange: false };
  };
}

let root: string;
let looseDir: string;
let server: FixtureServer;
let headOid: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-boot-"));
  await generateFixtures(root);
  looseDir = join(root, "loose");
  server = await startServer({ root: looseDir }); // no directory listing, no info/refs
  headOid = execFileSync("git", ["-C", looseDir, "rev-parse", "HEAD"]).toString().trim();
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("bootstrapRefs (no info/refs, no directory listing)", () => {
  it("finds the default branch by probing, skipping 404s", async () => {
    const f = serverFetcher(server.url);
    const refs = await bootstrapRefs(f);
    const main = refs.find((r) => r.name === "refs/heads/main");
    expect(main, "should discover refs/heads/main via HEAD + probe").toBeDefined();
    expect(main!.oid).toBe(headOid);
    // A probed-but-absent branch must simply be absent, never throw.
    expect(refs.find((r) => r.name === "refs/heads/master")).toBeUndefined();
  });

  it("engine.listRefs falls back to the probe when info/refs is missing", async () => {
    const engine = createEngine(serverFetcher(server.url));
    const refs = await engine.listRefs();
    expect(refs.branches).toContain("main");
  });
});
