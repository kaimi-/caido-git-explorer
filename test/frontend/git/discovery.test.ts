import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import {
  parseInfoRefs,
  parsePackedRefs,
  parseInfoPacks,
  synthesizeReaddir,
} from "../../../packages/frontend/src/git/discovery";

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

describe("discovery parsers", () => {
  it("parseInfoRefs keeps refs and drops peeled rows", () => {
    const text = [
      "1111111111111111111111111111111111111111\trefs/heads/main",
      "2222222222222222222222222222222222222222\trefs/tags/v1.0",
      "3333333333333333333333333333333333333333\trefs/tags/v1.0^{}",
    ].join("\n");
    expect(parseInfoRefs(text)).toEqual([
      { oid: "1".repeat(40), name: "refs/heads/main" },
      { oid: "2".repeat(40), name: "refs/tags/v1.0" },
    ]);
  });

  it("parsePackedRefs ignores comments and peeled lines", () => {
    const text = [
      "# pack-refs with: peeled fully-peeled sorted",
      "4444444444444444444444444444444444444444 refs/heads/feature",
      "^5555555555555555555555555555555555555555",
    ].join("\n");
    expect(parsePackedRefs(text)).toEqual([
      { oid: "4".repeat(40), name: "refs/heads/feature" },
    ]);
  });

  it("parseInfoPacks extracts pack base names", () => {
    const text = "P pack-abc123.pack\nP pack-def456.pack\n";
    expect(parseInfoPacks(text)).toEqual(["pack-abc123", "pack-def456"]);
  });
});

describe("synthesizeReaddir (real fixtures with update-server-info)", () => {
  let root: string;
  let branchesServer: FixtureServer;
  let packedServer: FixtureServer;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "gix-disc-"));
    await generateFixtures(root);
    branchesServer = await startServer({ root: join(root, "branches-tags") });
    packedServer = await startServer({ root: join(root, "packed") });
  }, 120_000);

  afterAll(async () => {
    await branchesServer.stop();
    await packedServer.stop();
  });

  it("lists branches from info/refs", async () => {
    const f = serverFetcher(branchesServer.url);
    const heads = await synthesizeReaddir(f, "refs/heads");
    expect(heads).toEqual(expect.arrayContaining(["main", "feature"]));
  });

  it("lists tags from info/refs", async () => {
    const f = serverFetcher(branchesServer.url);
    const tags = await synthesizeReaddir(f, "refs/tags");
    expect(tags).toEqual(["v1.0"]);
  });

  it("lists packs (.pack + .idx) from objects/info/packs", async () => {
    const f = serverFetcher(packedServer.url);
    const packs = await synthesizeReaddir(f, "objects/pack");
    expect(packs!.some((n) => n.endsWith(".idx"))).toBe(true);
    expect(packs!.some((n) => n.endsWith(".pack"))).toBe(true);
  });

  it("returns undefined for a path it does not synthesize", async () => {
    const f = serverFetcher(packedServer.url);
    expect(await synthesizeReaddir(f, "objects/info")).toBeUndefined();
  });
});
