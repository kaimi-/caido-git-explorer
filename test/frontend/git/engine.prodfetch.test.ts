import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import { createEngine } from "../../../packages/frontend/src/git/engine";
import { rpcFetcher, type GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import { toFetchResult } from "../../../packages/backend/src/transport";

/**
 * Builds a fetcher through the EXACT production mapping: HTTP response ->
 * `toFetchResult` (backend) -> base64 -> `rpcFetcher` (frontend). This mirrors
 * what the real Caido backend does, so it guards the bug the live checkpoint
 * caught: a 404 error page must become "not found" (null body), never bytes the
 * engine tries to inflate.
 */
function prodFetcher(base: string): GitFetcher {
  return rpcFetcher(async (path, range) => {
    const headers: Record<string, string> = {};
    if (range) headers["Range"] = `bytes=${range[0]}-${range[1]}`;
    const res = await fetch(`${base}/${path}`, { headers });
    const body = new Uint8Array(await res.arrayBuffer());
    return toFetchResult(res.status, body, res.status === 206);
  });
}

let root: string;
let server: FixtureServer;
let engine: ReturnType<typeof createEngine>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-prod-"));
  await generateFixtures(root);
  // "mixed": a packfile plus a loose top commit — the engine's lazy loose path.
  server = await startServer({ root: join(root, "mixed"), range: true });
  engine = createEngine(prodFetcher(server.url));
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("engine over the production fetch mapping", () => {
  it("reads the loose HEAD commit and a loose blob", async () => {
    const info = await engine.connect();
    expect(info.headOid).toMatch(/^[0-9a-f]{40}$/);
    const commit = await engine.readCommit(info.headOid!);
    const entries = await engine.readTree(commit.tree);
    const changelog = entries.find((e) => e.path === "CHANGELOG.md");
    expect(changelog?.type).toBe("blob");
    const bytes = await engine.readBlob(changelog!.oid);
    expect(new TextDecoder().decode(bytes)).toContain("loose commit");
  });

  it("reports a missing object as not-found, never an inflate/header error", async () => {
    let caught: unknown;
    try {
      await engine.readBlob("0".repeat(40));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    // The regression signature: feeding a 404 body to the inflater.
    expect((caught as Error).message).not.toMatch(/header check|incorrect header/i);
  });
});
