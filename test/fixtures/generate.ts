/**
 * Deterministic generator for exposed-`.git/` test fixtures.
 *
 * Builds real repositories with `git` into `<root>/<name>/`, each exercising a
 * different shape the plugin must handle (loose, packed, packed-multi, mixed,
 * no-head, detached, branches-tags, index-only, corrupt, sha256). `.git/info`
 * is published (via `git update-server-info`) for some fixtures and omitted for
 * others so discovery-with-info and bootstrap-without-info can both be tested.
 *
 * This file runs in the Node test environment only; it is never bundled into
 * the plugin.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.test",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.test",
  GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z",
  GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
};

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" });
}

export function looseObjectPath(gitdir: string, oid: string): string {
  return join(gitdir, "objects", oid.slice(0, 2), oid.slice(2));
}

function write(dir: string, rel: string, data: string | Uint8Array): void {
  const abs = join(dir, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, data);
}

function initRepo(dir: string, objectFormat?: "sha256"): void {
  mkdirSync(dir, { recursive: true });
  const args = ["init", "-q", "-b", "main"];
  if (objectFormat) args.push(`--object-format=${objectFormat}`);
  git(dir, args);
}

/** Build a two-commit working tree with nested dirs, a binary, a non-ASCII
 * path and a large file. Leaves everything as loose objects. */
function buildWorkingTree(dir: string): void {
  write(dir, "README.md", "# Fixture repository\n\nExposed .git test target.\n");
  write(dir, "src/index.js", "export const main = () => console.log('hi');\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "initial commit"]);

  write(dir, "src/lib/util.js", "export const add = (a, b) => a + b;\n");
  // binary file containing NUL and the full byte range
  const bin = new Uint8Array(512);
  for (let i = 0; i < bin.length; i++) bin[i] = i % 256;
  write(dir, "assets/logo.bin", bin);
  // non-ASCII directory and file name + unicode content
  write(dir, "docs/café/résumé.txt", "Ceci n'est pas une pipe — café ☕\n");
  // a large, highly compressible blob (~256 KiB)
  write(dir, "data/large.txt", "x".repeat(256 * 1024));
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "add lib, assets, docs, data"]);
}

function updateServerInfo(dir: string): void {
  git(dir, ["update-server-info"]);
}

/** Generate every fixture under `root`. Safe to call into a fresh temp dir. */
export async function generateFixtures(root: string): Promise<void> {
  mkdirSync(root, { recursive: true });

  // loose — loose objects only, no info published
  {
    const dir = join(root, "loose");
    initRepo(dir);
    buildWorkingTree(dir);
  }

  // packed — everything repacked into a single pack, loose removed, info published
  {
    const dir = join(root, "packed");
    initRepo(dir);
    buildWorkingTree(dir);
    git(dir, ["repack", "-adq"]);
    updateServerInfo(dir);
  }

  // packed-multi — two packfiles (a cross-pack delta is ensured in later tasks)
  {
    const dir = join(root, "packed-multi");
    initRepo(dir);
    buildWorkingTree(dir);
    git(dir, ["repack", "-adq"]); // pack #1
    write(dir, "src/extra.js", "export const extra = () => 42;\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "third commit"]);
    git(dir, ["repack", "-dq"]); // pack #2 from the newly-loose objects
    updateServerInfo(dir);
  }

  // delta — large, progressively-edited files repacked aggressively so git
  // actually emits OFS_DELTA chains (tiny repos never delta). Exercises the
  // real git delta encoding against the ranged reader + resolver.
  {
    const dir = join(root, "delta");
    initRepo(dir);
    let body = "";
    for (let line = 0; line < 400; line++) body += `line ${line}: the quick brown fox\n`;
    write(dir, "big.txt", body);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "base big file"]);
    for (let rev = 0; rev < 6; rev++) {
      body = `revision ${rev} header\n` + body + `appended tail for revision ${rev}\n`;
      write(dir, "big.txt", body);
      git(dir, ["add", "-A"]);
      git(dir, ["commit", "-q", "-m", `edit ${rev}`]);
    }
    git(dir, ["repack", "-adfq", "--window=50", "--depth=50"]);
    updateServerInfo(dir);
  }

  // mixed — a pack plus an extra loose commit
  {
    const dir = join(root, "mixed");
    initRepo(dir);
    buildWorkingTree(dir);
    git(dir, ["repack", "-adq"]);
    write(dir, "CHANGELOG.md", "## unreleased\n- loose commit\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "loose changelog"]);
    updateServerInfo(dir);
  }

  // no-head — HEAD removed
  {
    const dir = join(root, "no-head");
    initRepo(dir);
    buildWorkingTree(dir);
    rmSync(join(dir, ".git", "HEAD"));
  }

  // detached — HEAD points at a raw oid
  {
    const dir = join(root, "detached");
    initRepo(dir);
    buildWorkingTree(dir);
    const oid = git(dir, ["rev-parse", "HEAD"]).trim();
    writeFileSync(join(dir, ".git", "HEAD"), `${oid}\n`);
  }

  // branches-tags — multiple branches + an annotated tag, info published
  {
    const dir = join(root, "branches-tags");
    initRepo(dir);
    buildWorkingTree(dir);
    git(dir, ["checkout", "-q", "-b", "feature"]);
    write(dir, "feature.txt", "feature work\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "feature commit"]);
    git(dir, ["checkout", "-q", "main"]);
    git(dir, ["tag", "-a", "v1.0", "-m", "release 1.0"]);
    updateServerInfo(dir);
  }

  // index-only — index + blobs present, commit/tree/tag objects deleted
  {
    const dir = join(root, "index-only");
    initRepo(dir);
    buildWorkingTree(dir);
    const gitdir = join(dir, ".git");
    const listing = git(dir, [
      "cat-file",
      "--batch-check",
      "--batch-all-objects",
    ]);
    for (const line of listing.split("\n")) {
      const [oid, type] = line.trim().split(/\s+/);
      if (!oid || !type) continue;
      if (type === "commit" || type === "tree" || type === "tag") {
        rmSync(looseObjectPath(gitdir, oid), { force: true });
      }
    }
  }

  // corrupt — one loose object truncated to an invalid stream
  {
    const dir = join(root, "corrupt");
    initRepo(dir);
    buildWorkingTree(dir);
    const gitdir = join(dir, ".git");
    const oid = git(dir, ["rev-parse", "HEAD:README.md"]).trim();
    // git writes loose objects read-only; remove before writing the stub
    const objPath = looseObjectPath(gitdir, oid);
    rmSync(objPath, { force: true });
    writeFileSync(objPath, Buffer.from([0x78, 0x01, 0x00]));
  }

  // sha256 — unsupported object format, must be detected
  {
    const dir = join(root, "sha256");
    initRepo(dir, "sha256");
    buildWorkingTree(dir);
  }
}

/** List the fixtures this module produces. */
export const FIXTURE_NAMES = [
  "loose",
  "packed",
  "packed-multi",
  "mixed",
  "no-head",
  "detached",
  "branches-tags",
  "index-only",
  "corrupt",
  "sha256",
] as const;

// Allow `tsx test/fixtures/generate.ts <root>` for manual generation.
if (process.argv[1] && process.argv[1].endsWith("generate.ts")) {
  const target = process.argv[2];
  if (!target) {
    console.error("usage: tsx test/fixtures/generate.ts <root-dir>");
    process.exit(1);
  }
  generateFixtures(target).then(() => {
    const names = readdirSync(target);
    console.log(
      `generated ${names.length} fixtures in ${target}:`,
      names.join(", "),
    );
  });
}
