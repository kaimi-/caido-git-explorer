import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "../../fixtures/generate";
import { parseIdx } from "../../../packages/frontend/src/git/packReader";

let packDir: string;
let idxPath: string;
let packPath: string;
let idxBytes: Uint8Array;

/** Independent oracle: `git verify-pack -v` → [{oid,type,offset}]. */
function verifyPack(idxFile: string): { oid: string; type: string; offset: number }[] {
  const out = execFileSync("git", ["verify-pack", "-v", idxFile], { encoding: "utf8" });
  const rows: { oid: string; type: string; offset: number }[] = [];
  for (const line of out.split("\n")) {
    const m = /^([0-9a-f]{40})\s+(commit|tree|blob|tag)\s+\d+\s+\d+\s+(\d+)/.exec(line);
    if (m) rows.push({ oid: m[1]!, type: m[2]!, offset: Number(m[3]!) });
  }
  return rows;
}

beforeAll(async () => {
  const root = await mkdtemp(join(tmpdir(), "gix-idx-"));
  await generateFixtures(root);
  packDir = join(root, "packed", ".git", "objects", "pack");
  const names = await readdir(packDir);
  const idxName = names.find((n) => n.endsWith(".idx"))!;
  idxPath = join(packDir, idxName);
  packPath = join(packDir, idxName.replace(/\.idx$/, ".pack"));
  idxBytes = new Uint8Array(await readFile(idxPath));
}, 120_000);

afterAll(() => {
  /* temp dir left for the OS to reap */
});

function toHex(buf: Uint8Array): string {
  let s = "";
  for (const b of buf) s += b.toString(16).padStart(2, "0");
  return s;
}

describe("parseIdx (v2)", () => {
  it("entries() count matches git verify-pack", () => {
    const idx = parseIdx(idxBytes);
    const oracle = verifyPack(idxPath);
    expect(idx.entries().length).toBe(oracle.length);
  });

  it("byOid() returns the offset git reports for each object", () => {
    const idx = parseIdx(idxBytes);
    for (const row of verifyPack(idxPath)) {
      const found = idx.byOid(row.oid);
      expect(found, `oid ${row.oid} should be in the idx`).toBeDefined();
      expect(found!.offset).toBe(row.offset);
    }
    expect(idx.byOid("0".repeat(40))).toBeUndefined();
  });

  it("packChecksum matches the idx trailer and the pack's own trailing hash", async () => {
    const idx = parseIdx(idxBytes);
    // The idx trailer is packChecksum (20) then idxChecksum (20).
    const trailerPackSum = toHex(idxBytes.subarray(idxBytes.length - 40, idxBytes.length - 20));
    expect(idx.packChecksum).toBe(trailerPackSum);
    // The packfile's own last 20 bytes are that same SHA-1.
    const pack = new Uint8Array(await readFile(packPath));
    expect(idx.packChecksum).toBe(toHex(pack.subarray(pack.length - 20)));
  });

  it("ordered() gives each entry the next offset as an upper bound", () => {
    const idx = parseIdx(idxBytes);
    const ordered = idx.ordered();
    // Strictly increasing offsets; nextOffset is the following entry's offset.
    for (let i = 0; i < ordered.length - 1; i++) {
      expect(ordered[i]!.offset).toBeLessThan(ordered[i + 1]!.offset);
      expect(ordered[i]!.nextOffset).toBe(ordered[i + 1]!.offset);
    }
    expect(ordered.at(-1)!.nextOffset).toBeUndefined();
  });
});
