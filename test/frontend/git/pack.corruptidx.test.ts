import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import { createObjectSource } from "../../../packages/frontend/src/git/objectSource";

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
  root = await mkdtemp(join(tmpdir(), "gix-corruptidx-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  for (const s of servers) await s.stop();
});

describe("a corrupt .idx does not sink the whole packed repo", () => {
  it("skips the bad pack and still reads objects from the valid pack", async () => {
    const dir = join(root, "packed");
    const server = await startServer({ root: dir, range: true });
    servers.push(server);
    const real = serverFetcher(server.url);
    const BOGUS = "pack-" + "a".repeat(40);

    // Advertise an extra, bogus pack whose .idx is garbage.
    const fetcher: GitFetcher = async (path, range) => {
      if (path === ".git/objects/info/packs") {
        const r = await real(path, range);
        if (!r.bytes) return r;
        const text = `P ${BOGUS}.pack\n` + new TextDecoder().decode(r.bytes);
        const bytes = new TextEncoder().encode(text);
        return { ...r, bytes, byteLength: bytes.length };
      }
      if (path === `.git/objects/pack/${BOGUS}.idx`) {
        const bytes = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]); // not a valid idx
        return { bytes, status: 200, byteLength: bytes.length, cacheHit: false, fromRange: false };
      }
      return real(path, range);
    };

    const source = createObjectSource(fetcher, {});
    const oid = execFileSync("git", ["-C", dir, "rev-parse", "HEAD:README.md"]).toString().trim();
    const expected = new Uint8Array(execFileSync("git", ["-C", dir, "cat-file", "blob", oid]));

    const r = await source.readObject(oid);
    expect("type" in r && r.type).toBe("blob");
    if ("type" in r) expect(r.data).toEqual(expected);
  });
});
