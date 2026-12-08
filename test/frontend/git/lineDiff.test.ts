import { describe, expect, it } from "vitest";

import { lineDiff } from "../../../packages/frontend/src/git/lineDiff";

describe("lineDiff", () => {
  it("marks unchanged lines as context", () => {
    const rows = lineDiff("a\nb\nc\n", "a\nb\nc\n");
    expect(rows.every((r) => r.type === "ctx")).toBe(true);
    expect(rows.map((r) => r.text)).toEqual(["a", "b", "c"]);
  });

  it("marks an inserted line as add with a b-side number only", () => {
    const rows = lineDiff("a\nc\n", "a\nb\nc\n");
    const add = rows.find((r) => r.type === "add")!;
    expect(add.text).toBe("b");
    expect(add.aLine).toBeUndefined();
    expect(add.bLine).toBe(2);
  });

  it("marks a deleted line as del with an a-side number only", () => {
    const rows = lineDiff("a\nb\nc\n", "a\nc\n");
    const del = rows.find((r) => r.type === "del")!;
    expect(del.text).toBe("b");
    expect(del.aLine).toBe(2);
    expect(del.bLine).toBeUndefined();
  });

  it("represents a changed line as a delete followed by an add", () => {
    const rows = lineDiff("hello\n", "goodbye\n");
    expect(rows.map((r) => [r.type, r.text])).toEqual([
      ["del", "hello"],
      ["add", "goodbye"],
    ]);
  });

  it("refuses an oversized diff rather than doing O(n*m) work", () => {
    const big = Array.from({ length: 5000 }, (_, i) => `l${i}`).join("\n");
    const other = Array.from({ length: 5000 }, (_, i) => `x${i}`).join("\n");
    expect(() => lineDiff(big, other, 1_000_000)).toThrow();
  });
});
