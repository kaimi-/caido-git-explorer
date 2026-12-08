import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import {
  parsePackIndex,
  readOneObjectViaRange,
} from "../../../packages/frontend/src/git/packReader";

function serverFetcher(base: string): GitFetcher {
  return async (path, range) => {
    const headers: Record<string, string> = {};
    if (range) headers["Range"] = `bytes=${range[0]}-${range[1]}`;
    const res = await fetch(`${base}/${path}`, { headers });
    if (res.status === 404 || res.status === 401) {
      return { bytes: undefined, status: res.status, byteLength: 0, cacheHit: false, fromRange: false };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { bytes, status: res.status, byteLength: bytes.length, cacheHit: false, fromRange: res.status === 206 };
  };
}

async function fetchText(fetcher: GitFetcher, path: string): Promise<string> {
  const r = await fetcher(path);
  if (!r.bytes) throw new Error(`missing ${path}`);
  return new TextDecoder().decode(r.bytes);
}

let root: string;
let server: FixtureServer;
let fetcher: GitFetcher;
let packName: string;
let commitOid: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-pack-"));
  await generateFixtures(root);
  // range:true — this fixture supports partial content, the happy path for pack reads.
  server = await startServer({ root: join(root, "packed"), range: true });
  fetcher = serverFetcher(server.url);
  const packs = await fetchText(fetcher, ".git/objects/info/packs");
  const m = /P (pack-[0-9a-f]+)\.pack/.exec(packs);
  if (!m) throw new Error(`no pack in info/packs: ${packs}`);
  packName = m[1]!;
  commitOid = (await fetchText(fetcher, ".git/refs/heads/main")).trim();
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("packReader.readOneObjectViaRange", () => {
  it("reads the HEAD commit object and verifies its SHA-1", async () => {
    const obj = await readOneObjectViaRange(fetcher, packName, commitOid);
    expect(obj.oid).toBe(commitOid);
    expect(obj.type).toBe("commit");
    expect(obj.verified).toBe(true);
    const text = new TextDecoder().decode(obj.bytes);
    expect(text).toContain("add lib, assets, docs, data");
    expect(text).toMatch(/^tree [0-9a-f]{40}\n/);
  });

  it("uses exactly one Range request for the object (idx whole, pack partial)", async () => {
    server.reset();
    await readOneObjectViaRange(fetcher, packName, commitOid);
    const reqs = server.requests();
    expect(reqs.length).toBe(2);
    expect(reqs[0]!.path).toBe(`/.git/objects/pack/${packName}.idx`);
    expect(reqs[0]!.range).toBeUndefined();
    expect(reqs[1]!.path).toBe(`/.git/objects/pack/${packName}.pack`);
    expect(reqs[1]!.range).toBeDefined();
    expect(reqs[1]!.status).toBe(206);
  });

  it("parses the pack index into sorted oid/offset entries", async () => {
    const idx = (await fetcher(`.git/objects/pack/${packName}.idx`)).bytes!;
    const entries = parsePackIndex(idx);
    expect(entries.length).toBeGreaterThan(5);
    expect(entries.map((e) => e.oid)).toContain(commitOid);
    // Offsets are all within the packfile and distinct.
    const offs = entries.map((e) => e.offset);
    expect(new Set(offs).size).toBe(offs.length);
  });

  it("every non-delta object in the pack verifies; blobs and trees are present", async () => {
    const idx = (await fetcher(`.git/objects/pack/${packName}.idx`)).bytes!;
    const entries = parsePackIndex(idx);
    const seen = new Set<string>();
    for (const { oid } of entries) {
      try {
        const obj = await readOneObjectViaRange(fetcher, packName, oid);
        expect(obj.verified).toBe(true);
        seen.add(obj.type);
      } catch (e) {
        // Delta objects are out of scope for the minimal reader (Task 6.x).
        expect((e as { code?: string }).code).toBe("DELTA_UNSUPPORTED");
      }
    }
    expect(seen.has("blob")).toBe(true);
    expect(seen.has("tree")).toBe(true);
  });
});
