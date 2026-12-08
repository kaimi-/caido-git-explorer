import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures, looseObjectPath } from "./generate";

let root: string;

beforeAll(async () => {
  // git must be available in the test environment.
  execFileSync("git", ["--version"]);
  root = mkdtempSync(join(tmpdir(), "gix-fixtures-"));
  await generateFixtures(root);
}, 120_000);

afterAll(() => {
  // leave fixtures for inspection; tmp dir is cleaned by the OS
});

describe("generateFixtures", () => {
  it("loose: HEAD is a symbolic ref", () => {
    const head = readFileSync(join(root, "loose", ".git", "HEAD"), "utf8");
    expect(head).toMatch(/^ref:/);
  });

  it("packed: has a packfile", () => {
    const packs = readdirSync(join(root, "packed", ".git", "objects", "pack"));
    expect(packs.some((f) => f.endsWith(".pack"))).toBe(true);
  });

  it("packed-multi: has at least two packfiles", () => {
    const packs = readdirSync(
      join(root, "packed-multi", ".git", "objects", "pack"),
    ).filter((f) => f.endsWith(".pack"));
    expect(packs.length).toBeGreaterThanOrEqual(2);
  });

  it("mixed: has both a packfile and loose objects", () => {
    const gitdir = join(root, "mixed", ".git");
    const packs = readdirSync(join(gitdir, "objects", "pack")).filter((f) =>
      f.endsWith(".pack"),
    );
    const looseDirs = readdirSync(join(gitdir, "objects")).filter((n) =>
      /^[0-9a-f]{2}$/.test(n),
    );
    expect(packs.length).toBeGreaterThanOrEqual(1);
    expect(looseDirs.length).toBeGreaterThanOrEqual(1);
  });

  it("no-head: HEAD file is absent", () => {
    expect(existsSync(join(root, "no-head", ".git", "HEAD"))).toBe(false);
  });

  it("detached: HEAD is a raw oid, not a ref", () => {
    const head = readFileSync(
      join(root, "detached", ".git", "HEAD"),
      "utf8",
    ).trim();
    expect(head).toMatch(/^[0-9a-f]{40}$/);
  });

  it("branches-tags: has multiple branches and an annotated tag, plus info/refs", () => {
    const gitdir = join(root, "branches-tags", ".git");
    const heads = readdirSync(join(gitdir, "refs", "heads"));
    expect(heads).toContain("main");
    expect(heads).toContain("feature");
    expect(existsSync(join(gitdir, "refs", "tags", "v1.0"))).toBe(true);
    // update-server-info was run for this fixture
    expect(existsSync(join(gitdir, "info", "refs"))).toBe(true);
  });

  it("index-only: index present but the HEAD commit object is gone", () => {
    const gitdir = join(root, "index-only", ".git");
    expect(existsSync(join(gitdir, "index"))).toBe(true);
    const headOid = readFileSync(
      join(gitdir, "refs", "heads", "main"),
      "utf8",
    ).trim();
    expect(existsSync(looseObjectPath(gitdir, headOid))).toBe(false);
  });

  it("corrupt: a loose object is truncated to an invalid stream", () => {
    const gitdir = join(root, "corrupt", ".git");
    const readmeOid = execFileSync("git", ["rev-parse", "HEAD:README.md"], {
      cwd: join(root, "corrupt"),
      encoding: "utf8",
    }).trim();
    const stat = readFileSync(looseObjectPath(gitdir, readmeOid));
    // the real object is larger than the truncated stub we leave behind
    expect(stat.byteLength).toBeLessThan(16);
  });

  it("sha256: config declares the sha256 object format", () => {
    const cfg = readFileSync(join(root, "sha256", ".git", "config"), "utf8");
    expect(cfg).toMatch(/objectformat\s*=\s*sha256/i);
  });
});
