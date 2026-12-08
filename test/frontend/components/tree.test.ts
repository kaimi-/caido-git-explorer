import { describe, expect, it } from "vitest";

import {
  availabilityBadge,
  directChildren,
  flatten,
  matchesFilter,
} from "../../../packages/frontend/src/components/treeModel";
import type { TreeNode } from "../../../packages/frontend/src/state/repo";

function node(path: string, type: "blob" | "tree", over: Partial<TreeNode> = {}): TreeNode {
  const name = path.includes("/") ? path.slice(path.lastIndexOf("/") + 1) : path;
  return {
    name,
    path,
    type,
    oid: `oid-${path}`,
    childrenLoaded: type === "tree" ? Boolean(over.childrenLoaded) : false,
    availability: "not-retrieved",
    source: "commit",
    ...over,
  };
}

function sampleTree(): Map<string, TreeNode> {
  const m = new Map<string, TreeNode>();
  for (const n of [
    node("README.md", "blob"),
    node("src", "tree", { childrenLoaded: true }),
    node("src/index.ts", "blob"),
    node("src/util", "tree"),
  ]) {
    m.set(n.path, n);
  }
  return m;
}

describe("directChildren", () => {
  it("lists direct children only, directories first then by name", () => {
    const t = sampleTree();
    expect(directChildren(t, "").map((n) => n.path)).toEqual(["src", "README.md"]);
    expect(directChildren(t, "src").map((n) => n.path)).toEqual(["src/util", "src/index.ts"]);
  });
});

describe("flatten", () => {
  it("shows only root nodes when nothing is expanded", () => {
    const t = sampleTree();
    const rows = flatten(t, new Set(), "");
    expect(rows.map((r) => r.node.path)).toEqual(["src", "README.md"]);
    expect(rows.every((r) => r.depth === 0)).toBe(true);
  });

  it("inserts a directory's loaded children when it is expanded", () => {
    const t = sampleTree();
    const rows = flatten(t, new Set(["src"]), "");
    expect(rows.map((r) => r.node.path)).toEqual([
      "src",
      "src/util",
      "src/index.ts",
      "README.md",
    ]);
    const idx = rows.find((r) => r.node.path === "src/index.ts")!;
    expect(idx.depth).toBe(1);
  });

  it("a path filter shows matches and their ancestors, hiding the rest", () => {
    const t = sampleTree();
    const rows = flatten(t, new Set(), "index");
    const paths = rows.map((r) => r.node.path);
    expect(paths).toContain("src"); // ancestor of the match
    expect(paths).toContain("src/index.ts"); // the match
    expect(paths).not.toContain("README.md");
    expect(paths).not.toContain("src/util");
  });
});

describe("matchesFilter", () => {
  it("is a case-insensitive substring match on the path", () => {
    expect(matchesFilter("src/Index.ts", "index")).toBe(true);
    expect(matchesFilter("src/index.ts", "READ")).toBe(false);
    expect(matchesFilter("anything", "")).toBe(true);
  });
});

describe("availabilityBadge", () => {
  it("gives a distinct badge per availability state, coloured by Caido tokens", () => {
    const classes = (["available", "unavailable", "cached", "not-retrieved"] as const).map(
      (a) => availabilityBadge(a).cls,
    );
    expect(new Set(classes).size).toBe(4);
    // Token utilities (not hex) so the badge follows Caido's light/dark theme.
    for (const cls of classes) expect(cls).toMatch(/^text-fg-[a-z]+$/);
    expect(availabilityBadge("unavailable").label).toMatch(/unavail/i);
  });
});
