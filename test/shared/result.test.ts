import { describe, expect, it } from "vitest";

import { err, ok } from "../../packages/shared/src/result";

describe("Result", () => {
  it("ok wraps a value", () => {
    expect(ok(42)).toEqual({ kind: "Ok", value: 42 });
  });

  it("err wraps an error message", () => {
    expect(err<number>("bad")).toEqual({ kind: "Error", error: "bad" });
  });
});
