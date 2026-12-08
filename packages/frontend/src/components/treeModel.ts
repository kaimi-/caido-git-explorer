/**
 * Pure view-model for the lazy repository tree, extracted for headless testing.
 * The store holds a flat `Map<path, TreeNode>` that grows as directories are
 * expanded; these helpers turn it into an ordered, depth-tagged render list and
 * compute filtering + availability styling. The `.vue` components bind them.
 */
import type { Availability, TreeNode } from "@/state/repo";

export type FlatRow = { node: TreeNode; depth: number };

function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function depthOf(path: string): number {
  return path.split("/").length - 1;
}

/** Direct children of `parentPath`, directories first then case-insensitive by name. */
export function directChildren(
  tree: Map<string, TreeNode>,
  parentPath: string,
): TreeNode[] {
  const out: TreeNode[] = [];
  for (const node of tree.values()) {
    if (parentOf(node.path) === parentPath) out.push(node);
  }
  out.sort((a, b) => {
    if (a.type !== b.type) return a.type === "tree" ? -1 : 1;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
  return out;
}

/** Case-insensitive substring match on the full path (empty filter matches all). */
export function matchesFilter(path: string, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f) return true;
  return path.toLowerCase().includes(f);
}

function ancestorsOf(path: string): string[] {
  const parts = path.split("/");
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
  return out;
}

/**
 * Flatten the tree into display order. With no filter, a directory's children
 * appear only when its path is in `expanded`. With a filter, every node that
 * matches (and the ancestors needed to reach it) is shown, auto-expanded.
 */
export function flatten(
  tree: Map<string, TreeNode>,
  expanded: Set<string>,
  filter: string,
): FlatRow[] {
  const f = filter.trim();
  let keep: Set<string> | undefined;
  if (f) {
    keep = new Set();
    for (const node of tree.values()) {
      if (matchesFilter(node.path, f)) {
        keep.add(node.path);
        for (const a of ancestorsOf(node.path)) keep.add(a);
      }
    }
  }

  const rows: FlatRow[] = [];
  const walk = (parentPath: string): void => {
    for (const node of directChildren(tree, parentPath)) {
      if (keep && !keep.has(node.path)) continue;
      rows.push({ node, depth: depthOf(node.path) });
      if (node.type === "tree") {
        const open = keep ? true : expanded.has(node.path);
        if (open && node.childrenLoaded) walk(node.path);
      }
    }
  };
  walk("");
  return rows;
}

const EXT_ICON: Record<string, string> = {
  ts: "fab fa-js",
  tsx: "fab fa-js",
  js: "fab fa-js",
  jsx: "fab fa-js",
  mjs: "fab fa-js",
  json: "fas fa-code",
  html: "fas fa-code",
  xml: "fas fa-code",
  yml: "fas fa-code",
  yaml: "fas fa-code",
  css: "fas fa-palette",
  scss: "fas fa-palette",
  md: "fas fa-file-lines",
  txt: "fas fa-file-lines",
  rst: "fas fa-file-lines",
  py: "fab fa-python",
  rb: "fas fa-gem",
  go: "fas fa-code",
  rs: "fas fa-gear",
  sh: "fas fa-terminal",
  bash: "fas fa-terminal",
  png: "fas fa-image",
  jpg: "fas fa-image",
  jpeg: "fas fa-image",
  gif: "fas fa-image",
  svg: "fas fa-image",
  ico: "fas fa-image",
  webp: "fas fa-image",
  zip: "fas fa-file-zipper",
  gz: "fas fa-file-zipper",
  tar: "fas fa-file-zipper",
  pdf: "fas fa-file-pdf",
  lock: "fas fa-lock",
};

/** A Font Awesome icon class for a tree node (cosmetic; validated live). */
export function fileIcon(node: {
  name: string;
  type: "blob" | "tree" | "commit";
}): string {
  if (node.type === "tree") return "fas fa-folder";
  if (node.type === "commit") return "fas fa-code-commit";
  const dot = node.name.lastIndexOf(".");
  const ext = dot >= 0 ? node.name.slice(dot + 1).toLowerCase() : "";
  return EXT_ICON[ext] ?? "fas fa-file";
}

/** `cls` is a Caido colour-token utility, so it follows the light/dark theme. */
export type Badge = { label: string; cls: string };

/** Badge (label + token colour class) for an availability state. */
export function availabilityBadge(a: Availability): Badge {
  switch (a) {
    case "available":
      return { label: "available", cls: "text-fg-success" };
    case "cached":
      return { label: "cached", cls: "text-fg-info" };
    case "unavailable":
      return { label: "unavailable", cls: "text-fg-danger" };
    default:
      return { label: "not retrieved", cls: "text-fg-muted" };
  }
}
