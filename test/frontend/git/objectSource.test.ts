import { execFileSync } from "node:child_process";
import { mkdtemp, readdir } from "node:fs/promises";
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

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-objsrc-"));
  await generateFixtures(root);
  packedDir = join(root, "packed");
}, 120_000);

/** A blob oid stored in the pack, plus its expected bytes (from git). */
function aPackedBlob(dir: string, file: string): { oid: string; bytes: Uint8Array } {
  const oid = execFileSync("git", ["-C", dir, "rev-parse", `HEAD:${file}`]).toString().trim();
  const bytes = new Uint8Array(execFileSync("git", ["-C", dir, "cat-file", "blob", oid]));
  return { oid, bytes };
}

describe("createObjectSource", () => {
  it("(a) reads a packed object via ranged reads, with no whole-pack GET", async () => {
    const server = await startServer({ root: packedDir, range: true });
    try {
      const fetcher = serverFetcher(server.url);
      const source = createObjectSource(fetcher, {});
      const { oid, bytes } = aPackedBlob(packedDir, "README.md");

      const r = await source.readObject(oid);
      expect("type" in r && r.type).toBe("blob");
      if ("type" in r) expect(r.data).toEqual(bytes);

      // No full .pack GET: every .pack request carried a Range header.
      const packGets = server.requests().filter((q) => q.path.endsWith(".pack"));
      expect(packGets.length).toBeGreaterThan(0);
      for (const q of packGets) expect(q.range, "pack GET should be ranged").toBeDefined();
    } finally {
      await server.stop();
    }
  });

  it("(b) falls back to a confirmed whole-pack download when Range is unsupported", async () => {
    const server = await startServer({ root: packedDir, range: false });
    try {
      const fetcher = serverFetcher(server.url);
      let confirmed: { name: string; size: number } | undefined;
      const source = createObjectSource(fetcher, {
        maxPackBytes: 50 * 1024 * 1024,
        confirmWholePack: (name, size) => {
          confirmed = { name, size };
          return true;
        },
      });
      const { oid, bytes } = aPackedBlob(packedDir, "README.md");

      const r = await source.readObject(oid);
      expect("type" in r && r.type).toBe("blob");
      if ("type" in r) expect(r.data).toEqual(bytes);

      expect(confirmed, "whole-pack confirmation should have been requested").toBeDefined();
      // Exactly one .pack GET: the ranged request the server answered with the
      // full 200 body. Subsequent slices are served from memory, not the wire.
      const packGets = server.requests().filter((q) => q.path.endsWith(".pack"));
      expect(packGets).toHaveLength(1);
    } finally {
      await server.stop();
    }
  });

  it("(b2) refuses the whole-pack fallback when it exceeds maxPackBytes", async () => {
    const server = await startServer({ root: packedDir, range: false });
    try {
      const fetcher = serverFetcher(server.url);
      const source = createObjectSource(fetcher, { maxPackBytes: 1 }); // tiny cap
      const { oid } = aPackedBlob(packedDir, "README.md");
      const r = await source.readObject(oid);
      expect("unavailable" in r).toBe(true);
    } finally {
      await server.stop();
    }
  });

  it("(c) reset() drops stale pack offsets so a changed pack re-resolves", async () => {
    // Generation A: the `packed` fixture. Generation B: `delta` (different pack,
    // different checksum). A mutable fetcher serves the current generation; the
    // oid we read in B does not exist in A.
    const serverA = await startServer({ root: packedDir, range: true });
    const serverB = await startServer({ root: join(root, "delta"), range: true });
    try {
      let gen: "A" | "B" = "A";
      const fa = serverFetcher(serverA.url);
      const fb = serverFetcher(serverB.url);
      const fetcher: GitFetcher = (path, range) => (gen === "A" ? fa : fb)(path, range);

      const source = createObjectSource(fetcher, {});

      const a = aPackedBlob(packedDir, "README.md");
      const ra = await source.readObject(a.oid);
      expect("type" in ra && ra.data).toEqual(a.bytes);

      // Switch generations. Without reset, the cached A index has no oid B.
      gen = "B";
      const b = aPackedBlob(join(root, "delta"), "big.txt");
      const stale = await source.readObject(b.oid);
      expect("unavailable" in stale, "B's oid is absent from cached A index").toBe(true);

      // After reset, info/packs + indexes reload for generation B.
      source.reset();
      const fresh = await source.readObject(b.oid);
      expect("type" in fresh && fresh.data).toEqual(b.bytes);
    } finally {
      await serverA.stop();
      await serverB.stop();
    }
  });
});
