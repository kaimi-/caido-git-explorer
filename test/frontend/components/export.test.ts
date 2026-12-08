import { describe, expect, it } from "vitest";

import {
  collectTreeFiles,
  sanitizeZipPath,
} from "../../../packages/frontend/src/components/exportModel";
import type { TreeEntry } from "../../../packages/frontend/src/git/engine";

describe("sanitizeZipPath", () => {
  it("strips traversal, absolute roots, backslashes and control chars", () => {
    expect(sanitizeZipPath("src/index.ts")).toBe("src/index.ts");
    expect(sanitizeZipPath("../../etc/passwd")).toBe("etc/passwd");
    expect(sanitizeZipPath("/abs/path")).toBe("abs/path");
    expect(sanitizeZipPath("a/../../b")).toBe("b");
    expect(sanitizeZipPath("win\\style\\name")).toBe("win/style/name");
    expect(sanitizeZipPath("bad\u0000name/x")).toBe("badname/x");
    expect(sanitizeZipPath("./a/./b")).toBe("a/b");
  });
});

function fakeTreeEngine() {
  const trees: Record<string, TreeEntry[]> = {
    troot: [
      { mode: "100644", path: "README.md", oid: "bread", type: "blob" },
      { mode: "040000", path: "src", oid: "tsrc", type: "tree" },
    ],
    tsrc: [
      { mode: "100644", path: "index.ts", oid: "bindex", type: "blob" },
      { mode: "040000", path: "deep", oid: "tdeep", type: "tree" },
    ],
    tdeep: [{ mode: "100644", path: "x.txt", oid: "bx", type: "blob" }],
  };
  return {
    async readTree(oid: string): Promise<TreeEntry[]> {
      return trees[oid] ?? [];
    },
  };
}

describe("collectTreeFiles", () => {
  it("recursively collects every blob with its full path and oid", async () => {
    const { files, truncated } = await collectTreeFiles(fakeTreeEngine(), "troot");
    expect(truncated).toBe(false);
    expect(files).toEqual([
      { path: "README.md", oid: "bread" },
      { path: "src/index.ts", oid: "bindex" },
      { path: "src/deep/x.txt", oid: "bx" },
    ]);
  });

  it("stops at maxFiles and reports truncation", async () => {
    const { files, truncated } = await collectTreeFiles(fakeTreeEngine(), "troot", {
      maxFiles: 2,
    });
    expect(files).toHaveLength(2);
    expect(truncated).toBe(true);
  });
});
