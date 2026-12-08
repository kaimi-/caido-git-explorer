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
    return { bytes, status: res.status, byteLength: bytes.length, cacheHit: false, fromRange: res.status === 206 };
  };
}

let root: string;
const servers: FixtureServer[] = [];

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-reflog-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  for (const s of servers) await s.stop();
});

describe("engine.readReflog", () => {
  it("fetches and parses .git/logs/HEAD into entries ending at the current HEAD", async () => {
    const dir = join(root, "loose");
    const server = await startServer({ root: dir });
    servers.push(server);
    const engine = createEngine(serverFetcher(server.url));

    const entries = await engine.readReflog("logs/HEAD");
    expect(entries.length).toBeGreaterThanOrEqual(1);

    const head = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"]).toString().trim();
    // The last reflog entry's new oid is the current HEAD.
    expect(entries[entries.length - 1]!.newOid).toBe(head);
    // The first entry was created from the empty oid (initial commit).
    expect(entries[0]!.oldOid).toBe("0".repeat(40));
  });

  it("returns an empty list when the log is absent", async () => {
    const dir = join(root, "loose");
    const server = await startServer({ root: dir });
    servers.push(server);
    const engine = createEngine(serverFetcher(server.url));
    expect(await engine.readReflog("logs/refs/heads/does-not-exist")).toEqual([]);
  });
});
