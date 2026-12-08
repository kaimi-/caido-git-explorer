import { execFileSync } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { startServer, type FixtureServer } from "../../fixtures/server";
import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import {
  parseIdx,
  readPackedRaw,
  readPackedRawAt,
  type RawPackObject,
} from "../../../packages/frontend/src/git/packReader";
import { createHash } from "node:crypto";

import {
  applyDelta,
  resolvePacked,
  resolveVerified,
  type ObjectSources,
  type PackSource,
} from "../../../packages/frontend/src/git/packResolve";

// ---- delta encoding helpers (target = base + suffix) ----
function encodeVarint(n: number): number[] {
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out;
}

/** Build a git delta whose result is `base` followed by `suffix`. */
function encodeDelta(base: Uint8Array, suffix: Uint8Array): Uint8Array {
  const bytes: number[] = [];
  bytes.push(...encodeVarint(base.length)); // source size
  bytes.push(...encodeVarint(base.length + suffix.length)); // target size
  // copy op: whole base (offset 0, size = base.length as two LE bytes)
  bytes.push(0x80 | 0x10 | 0x20, base.length & 0xff, (base.length >> 8) & 0xff);
  // insert op: suffix (length must be <= 127 for this helper)
  bytes.push(suffix.length, ...suffix);
  return Uint8Array.from(bytes);
}

const enc = (s: string) => new TextEncoder().encode(s);
const plain = (type: number, data: Uint8Array): RawPackObject => ({ type, data });
const refDelta = (baseOid: string, data: Uint8Array): RawPackObject => ({
  baseRef: { kind: "ref", value: baseOid },
  data,
});
const ofsDelta = (offset: number, data: Uint8Array): RawPackObject => ({
  baseRef: { kind: "ofs", value: offset },
  data,
});

/** A synthetic ObjectSources from in-memory oid/offset maps. */
function synthSources(
  packName: string,
  byOid: Record<string, RawPackObject>,
  byOffset: Record<number, RawPackObject> = {},
  loose: Record<string, { type: "blob"; data: Uint8Array }> = {},
  maxDeltaDepth = 10,
): ObjectSources {
  const pack: PackSource = {
    name: packName,
    readRaw: async (oid) => {
      const o = byOid[oid];
      if (!o) throw new Error(`not in pack: ${oid}`);
      return o;
    },
    readRawAt: async (off) => {
      const o = byOffset[off];
      if (!o) throw new Error(`no object at ${off}`);
      return o;
    },
  };
  return {
    packForOid: (oid) => (oid in byOid ? pack : undefined),
    readLoose: async (oid) => loose[oid],
    maxDeltaDepth,
  };
}

describe("applyDelta", () => {
  it("reconstructs base+suffix from a copy+insert delta", () => {
    const base = enc("the quick brown fox");
    const suffix = enc(" jumps");
    const out = applyDelta(base, encodeDelta(base, suffix));
    expect(new TextDecoder().decode(out)).toBe("the quick brown fox jumps");
  });

  it("rejects an oversized declared target before allocating (bomb guard)", () => {
    // base size 0, target size 2e9 — a tiny delta that would allocate ~2 GB.
    const delta = Uint8Array.from([...encodeVarint(0), ...encodeVarint(2_000_000_000)]);
    expect(() => applyDelta(new Uint8Array(0), delta, 1_000_000)).toThrow(/exceeds cap/);
  });
});

function blobOid(data: Uint8Array): string {
  return createHash("sha1")
    .update(Buffer.from(`blob ${data.length}\0`))
    .update(Buffer.from(data))
    .digest("hex");
}

describe("resolveVerified", () => {
  it("returns the object when its bytes hash to the requested oid", async () => {
    const data = enc("hello world");
    const oid = blobOid(data);
    const s = synthSources("p", { [oid]: plain(3, data) });
    const r = await resolveVerified(s, oid);
    expect(r).toEqual({ type: "blob", data });
  });

  it("marks a hash mismatch unavailable (stale-pack-splice guard)", async () => {
    const wrongOid = "0".repeat(40);
    const s = synthSources("p", { [wrongOid]: plain(3, enc("not matching")) });
    const r = await resolveVerified(s, wrongOid);
    expect("unavailable" in r && r.reason).toMatch(/oid mismatch/);
  });
});

describe("resolvePacked (synthetic edge cases)", () => {
  it("applies a REF_DELTA against its base", async () => {
    const base = enc("hello world");
    const s = synthSources("p", {
      base1: plain(3, base),
      t1: refDelta("base1", encodeDelta(base, enc("!"))),
    });
    const r = await resolvePacked(s, "t1");
    expect(r).toEqual({ type: "blob", data: enc("hello world!") });
  });

  it("applies an OFS_DELTA against its base offset", async () => {
    const base = enc("alpha");
    const s = synthSources("p", { t2: ofsDelta(1000, encodeDelta(base, enc("-beta"))) }, {
      1000: plain(3, base),
    });
    const r = await resolvePacked(s, "t2");
    expect(r).toEqual({ type: "blob", data: enc("alpha-beta") });
  });

  it("resolves a deep delta-of-delta chain", async () => {
    const base = enc("A");
    const mid = enc("AB");
    const s = synthSources("p", {
      base3: plain(3, base),
      mid3: refDelta("base3", encodeDelta(base, enc("B"))),
      top3: refDelta("mid3", encodeDelta(mid, enc("C"))),
    });
    const r = await resolvePacked(s, "top3");
    expect(r).toEqual({ type: "blob", data: enc("ABC") });
  });

  it("resolves a cross-pack REF_DELTA (base lives in another pack)", async () => {
    const base = enc("shared base");
    const packA: PackSource = {
      name: "A",
      readRaw: async (oid) => {
        if (oid === "tx") return refDelta("by", encodeDelta(base, enc("+A")));
        throw new Error("not in A");
      },
      readRawAt: async () => {
        throw new Error("no offsets");
      },
    };
    const packB: PackSource = {
      name: "B",
      readRaw: async (oid) => {
        if (oid === "by") return plain(3, base);
        throw new Error("not in B");
      },
      readRawAt: async () => {
        throw new Error("no offsets");
      },
    };
    const sources: ObjectSources = {
      packForOid: (oid) => (oid === "tx" ? packA : oid === "by" ? packB : undefined),
      readLoose: async () => undefined,
      maxDeltaDepth: 10,
    };
    const r = await resolvePacked(sources, "tx");
    expect(r).toEqual({ type: "blob", data: enc("shared base+A") });
  });

  it("falls back to a loose base", async () => {
    const base = enc("loose base");
    const s = synthSources(
      "p",
      { tl: refDelta("looseBase", encodeDelta(base, enc("!"))) },
      {},
      { looseBase: { type: "blob", data: base } },
    );
    const r = await resolvePacked(s, "tl");
    expect(r).toEqual({ type: "blob", data: enc("loose base!") });
  });

  it("reports a missing base as unavailable (no throw/hang)", async () => {
    const s = synthSources("p", { tm: refDelta("ghost", encodeDelta(enc("x"), enc("y"))) });
    const r = await resolvePacked(s, "tm");
    expect(r).toEqual({ unavailable: true, reason: "missing" });
  });

  it("terminates a cyclic chain with a cycle error", async () => {
    const s = synthSources("p", {
      a: refDelta("b", encodeDelta(enc("x"), enc("y"))),
      b: refDelta("a", encodeDelta(enc("x"), enc("y"))),
    });
    const r = await resolvePacked(s, "a");
    expect(r).toEqual({ unavailable: true, reason: "cycle" });
  });

  it("reports depth beyond maxDeltaDepth as unavailable", async () => {
    const base = enc("A");
    const s = synthSources(
      "p",
      {
        base4: plain(3, base),
        d1: refDelta("base4", encodeDelta(base, enc("1"))),
        d2: refDelta("d1", encodeDelta(enc("A1"), enc("2"))),
        d3: refDelta("d2", encodeDelta(enc("A12"), enc("3"))),
      },
      {},
      {},
      2, // maxDeltaDepth
    );
    const r = await resolvePacked(s, "d3");
    expect(r).toEqual({ unavailable: true, reason: "depth" });
  });
});

// ---- real-fixture end-to-end: every packed object == git cat-file ----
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

describe("resolvePacked (real fixtures, every object == git cat-file)", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "gix-delta-"));
    await generateFixtures(root);
  }, 120_000);

  // `packed` has no deltas (tiny repo); `delta` has real git OFS_DELTA chains.
  for (const name of ["packed", "delta"]) {
    it(`reconstructs all objects in '${name}', matching git for type and bytes`, async () => {
      const dir = join(root, name);
      const server = await startServer({ root: dir, range: true });
      try {
        const fetcher = serverFetcher(server.url);
        const packNames = await readdir(join(dir, ".git", "objects", "pack"));
        const packName = packNames.find((n) => n.endsWith(".pack"))!.replace(/\.pack$/, "");
        const idxBytes = (await fetcher(`.git/objects/pack/${packName}.idx`)).bytes!;
        const idx = parseIdx(idxBytes);

        const pack: PackSource = {
          name: packName,
          readRaw: (oid) => readPackedRaw(fetcher, packName, idx, oid),
          readRawAt: (off) => readPackedRawAt(fetcher, packName, idx, off),
        };
        const sources: ObjectSources = {
          packForOid: (oid) => (idx.byOid(oid) ? pack : undefined),
          readLoose: async () => undefined,
          maxDeltaDepth: 50,
        };

        for (const { oid } of idx.entries()) {
          const type = execFileSync("git", ["-C", dir, "cat-file", "-t", oid]).toString().trim();
          const expected = new Uint8Array(execFileSync("git", ["-C", dir, "cat-file", type, oid]));
          const r = await resolvePacked(sources, oid);
          expect("type" in r, `oid ${oid} should resolve`).toBe(true);
          if ("type" in r) {
            expect(r.type).toBe(type);
            expect(r.data).toEqual(expected);
          }
        }
      } finally {
        await server.stop();
      }
    }, 120_000);
  }
});
