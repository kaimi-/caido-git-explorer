/**
 * Export helpers (spec §8): recursively collect the working-tree files of a
 * revision and sanitize their paths for a ZIP archive. Pure/engine-driven and
 * unit-tested; the store orchestrates fetching + zipping, the UI the download.
 *
 * Export is an explicit, user-initiated bulk action — the only place the plugin
 * walks a whole tree. It is bounded by `maxFiles`, and a missing object is
 * skipped rather than aborting (a partial repository still exports what it has).
 */
import type { TreeEntry } from "@/git/engine";

export type ExportEntry = { path: string; oid: string };
export type CollectResult = { files: ExportEntry[]; truncated: boolean };

type TreeReader = { readTree(oid: string): Promise<TreeEntry[]> };

const DEFAULT_MAX_FILES = 20_000;

/** Depth-first walk collecting every blob under `rootTreeOid` with its path. */
export async function collectTreeFiles(
  engine: TreeReader,
  rootTreeOid: string,
  opts: { maxFiles?: number } = {},
): Promise<CollectResult> {
  const maxFiles = opts.maxFiles ?? DEFAULT_MAX_FILES;
  const files: ExportEntry[] = [];
  let truncated = false;

  const walk = async (treeOid: string, prefix: string): Promise<void> => {
    if (truncated) return;
    let entries: TreeEntry[];
    try {
      entries = await engine.readTree(treeOid);
    } catch {
      return; // unreadable subtree — skip, keep the rest (partial repos)
    }
    for (const entry of entries) {
      if (truncated) return;
      const path = prefix ? `${prefix}/${entry.path}` : entry.path;
      if (entry.type === "tree") {
        await walk(entry.oid, path);
      } else if (entry.type === "blob") {
        if (files.length >= maxFiles) {
          truncated = true;
          return;
        }
        files.push({ path, oid: entry.oid });
      }
      // `commit` entries are submodule pointers — nothing to export.
    }
  };

  await walk(rootTreeOid, "");
  return { files, truncated };
}

/**
 * Make a tree path safe to place in a ZIP: forward slashes only, no leading
 * root, no `.`/`..` traversal segments, and no control characters (spec §9:
 * path traversal and malicious filenames during export).
 */
export function sanitizeZipPath(path: string): string {
  const cleaned = path
    .replace(/\\/g, "/")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]/g, "");
  const out: string[] = [];
  for (const seg of cleaned.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      out.pop(); // resolve a parent reference; never escapes the archive root
      continue;
    }
    out.push(seg);
  }
  return out.join("/");
}
