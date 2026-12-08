/**
 * Directory discovery for an exposed `.git/` served over HTTP, where there is
 * no real filesystem to list. We synthesize the listings isomorphic-git and the
 * UI need from the published index files:
 *  - `refs/heads` and `refs/tags` from `info/refs` and `packed-refs`,
 *  - `objects/pack` from `objects/info/packs`.
 *
 * All parsers are pure and tolerant of partial/garbage input (spec: treat
 * remote data as untrusted; a malformed line is skipped, never fatal). When an
 * index file is absent the synthesized listing is empty, and the bootstrap
 * probe (Task 8.2) takes over.
 */
import type { GitFetcher } from "./fetcher";

export type RefEntry = { name: string; oid: string };

/** Parse `info/refs`: lines of `<oid>\t<refname>`. Peeled `^{}` rows dropped. */
export function parseInfoRefs(text: string): RefEntry[] {
  const out: RefEntry[] = [];
  for (const line of text.split("\n")) {
    const m = /^([0-9a-f]{40,64})\t(.+?)(\^\{\})?$/.exec(line.trim());
    if (m && m[3] === undefined) out.push({ oid: m[1]!, name: m[2]! });
  }
  return out;
}

/** Parse `packed-refs`: `<oid> <refname>` lines; `#` comments and `^peeled`
 * lines are ignored. */
export function parsePackedRefs(text: string): RefEntry[] {
  const out: RefEntry[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("^"))
      continue;
    const m = /^([0-9a-f]{40,64})\s+(.+)$/.exec(trimmed);
    if (m) out.push({ oid: m[1]!, name: m[2]! });
  }
  return out;
}

/** Parse `objects/info/packs`: `P <name>.pack` lines → base pack names. */
export function parseInfoPacks(text: string): string[] {
  const names: string[] = [];
  for (const m of text.matchAll(/^P\s+(pack-[0-9a-f]+)\.pack\s*$/gm)) {
    names.push(m[1]!);
  }
  return names;
}

/** A text file's contents; undefined when it is missing or empty. */
async function fetchText(
  fetcher: GitFetcher,
  path: string,
): Promise<string | undefined> {
  const r = await fetcher(path);
  if (!r.bytes) return undefined;
  const text = new TextDecoder().decode(r.bytes);
  return text === "" ? undefined : text;
}

/** All refs known from `info/refs` + `packed-refs` (deduped, info wins). */
async function discoverRefs(fetcher: GitFetcher): Promise<RefEntry[]> {
  const byName = new Map<string, string>();
  const packed = await fetchText(fetcher, ".git/packed-refs");
  if (packed !== undefined)
    for (const r of parsePackedRefs(packed)) byName.set(r.name, r.oid);
  const info = await fetchText(fetcher, ".git/info/refs");
  if (info !== undefined)
    for (const r of parseInfoRefs(info)) byName.set(r.name, r.oid);
  return [...byName].map(([name, oid]) => ({ name, oid }));
}

/**
 * Common ref paths to probe when nothing is published (no `info/refs`, no
 * directory listing) — adapted from git-dumper's known-path list. HEAD is read
 * first to learn the actual default branch, which is added to the probe set.
 */
const CANDIDATE_REFS = [
  "refs/heads/main",
  "refs/heads/master",
  "refs/heads/develop",
  "refs/heads/trunk",
  "refs/remotes/origin/HEAD",
  "refs/remotes/origin/main",
  "refs/remotes/origin/master",
];

/**
 * Discover refs on a server with no listing and no `info/refs`: read HEAD to
 * learn the default branch, merge any `packed-refs`, then probe a known path
 * list. Missing paths (404) are skipped, never fatal — a partial repository
 * still yields whatever refs are reachable (owner's hard rule).
 */
export async function bootstrapRefs(fetcher: GitFetcher): Promise<RefEntry[]> {
  const found = new Map<string, string>();
  const toProbe = new Set(CANDIDATE_REFS);

  const head = await fetchText(fetcher, ".git/HEAD");
  if (head !== undefined) {
    const m = /^ref:\s+(\S+)/.exec(head.trim());
    if (m) toProbe.add(m[1]!);
  }

  const packed = await fetchText(fetcher, ".git/packed-refs");
  if (packed !== undefined)
    for (const r of parsePackedRefs(packed)) found.set(r.name, r.oid);

  for (const ref of toProbe) {
    const txt = await fetchText(fetcher, `.git/${ref}`);
    if (txt === undefined) continue;
    const t = txt.trim();
    if (/^[0-9a-f]{40,64}$/.test(t)) {
      found.set(ref, t);
      continue;
    }
    const sym = /^ref:\s+(\S+)/.exec(t);
    if (sym) {
      const target = await fetchText(fetcher, `.git/${sym[1]}`);
      if (target !== undefined && /^[0-9a-f]{40,64}$/.test(target.trim())) {
        found.set(sym[1]!, target.trim());
      }
    }
  }
  return [...found].map(([name, oid]) => ({ name, oid }));
}

/** Pack base names published in `objects/info/packs`. */
async function discoverPacks(fetcher: GitFetcher): Promise<string[]> {
  const text = await fetchText(fetcher, ".git/objects/info/packs");
  return text !== undefined ? parseInfoPacks(text) : [];
}

/**
 * Synthesize a directory listing for a `.git`-relative path, or undefined when this
 * path is not one we synthesize (the caller then falls back to ENOENT).
 */
export async function synthesizeReaddir(
  fetcher: GitFetcher,
  path: string,
): Promise<string[] | undefined> {
  const key = path
    .replace(/^\.\//, "")
    .replace(/^\.git\//, "")
    .replace(/\/$/, "");
  if (key === "objects/pack") {
    const packs = await discoverPacks(fetcher);
    return packs.flatMap((n) => [`${n}.pack`, `${n}.idx`]);
  }
  const refPrefix =
    key === "refs/heads"
      ? "refs/heads/"
      : key === "refs/tags"
        ? "refs/tags/"
        : undefined;
  if (refPrefix !== undefined) {
    const refs = await discoverRefs(fetcher);
    return refs
      .filter((r) => r.name.startsWith(refPrefix))
      .map((r) => r.name.slice(refPrefix.length));
  }
  return undefined;
}
