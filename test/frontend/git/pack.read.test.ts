import { execFileSync } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import { parseIdx, readPackedRaw } from "../../../packages/frontend/src/git/packReader";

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
let packedDir: string;
let server: FixtureServer;
let fetcher: GitFetcher;
let packName: string;
let idxBytes: Uint8Array;

/** A blob oid that git stored NON-delta (verify-pack line has 5 fields). */
function pickNonDeltaBlob(idxFile: string): string {
  const out = execFileSync("git", ["verify-pack", "-v", idxFile], { encoding: "utf8" });
  for (const line of out.split("\n")) {
    const m = /^([0-9a-f]{40}) blob (\d+) (\d+) (\d+)\s*$/.exec(line.replace(/\s+/g, " ").trim() + " ");
    if (m) return m[1]!;
  }
  throw new Error("no non-delta blob found in pack");
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-packread-"));
  await generateFixtures(root);
  packedDir = join(root, "packed");
  server = await startServer({ root: packedDir, range: true });
  fetcher = serverFetcher(server.url);
  const packNames = await readdir(join(packedDir, ".git", "objects", "pack"));
  packName = packNames.find((n) => n.endsWith(".pack"))!.replace(/\.pack$/, "");
  const idxRes = await fetcher(`.git/objects/pack/${packName}.idx`);
  idxBytes = idxRes.bytes!;
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("readPackedRaw (ranged, non-delta)", () => {
  it("reads a non-delta blob via a single Range request, bytes == git cat-file", async () => {
    const idxFile = join(packedDir, ".git", "objects", "pack", `${packName}.idx`);
    const blobOid = pickNonDeltaBlob(idxFile);
    const expected = new Uint8Array(
      execFileSync("git", ["-C", packedDir, "cat-file", "blob", blobOid]),
    );

    server.reset();
    const idx = parseIdx(idxBytes);
    const obj = await readPackedRaw(fetcher, packName, idx, blobOid);

    expect("type" in obj).toBe(true);
    if ("type" in obj) {
      expect(obj.type).toBe(3); // OBJ_BLOB
      expect(obj.data).toEqual(expected);
    }

    // Only the pack window was fetched (idx was fetched before reset).
    const reqs = server.requests();
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.path).toContain(`${packName}.pack`);
    expect(reqs[0]!.range).toMatch(/^bytes=\d+-\d+$/);
  });
});
