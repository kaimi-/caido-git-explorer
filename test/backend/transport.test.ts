import { describe, expect, it } from "vitest";

import { resolveUrl } from "../../packages/backend/src/transport";

describe("resolveUrl", () => {
  it("joins a base pointing at .git/ with a .git-prefixed path without doubling", () => {
    expect(resolveUrl("https://host.test/.git/", ".git/HEAD")).toBe(
      "https://host.test/.git/HEAD",
    );
  });

  it("joins a repo-root base", () => {
    expect(resolveUrl("https://host.test/", ".git/objects/ab/cd")).toBe(
      "https://host.test/.git/objects/ab/cd",
    );
  });

  it("joins a base pointing at .git without a trailing slash", () => {
    expect(resolveUrl("https://host.test/.git", ".git/config")).toBe(
      "https://host.test/.git/config",
    );
  });

  it("preserves a subpath before .git", () => {
    expect(resolveUrl("https://host.test/app/.git/", ".git/refs/heads/main")).toBe(
      "https://host.test/app/.git/refs/heads/main",
    );
  });

  it("tolerates redundant slashes and whitespace", () => {
    expect(resolveUrl("  https://host.test/app/.git//  ", "/.git/HEAD")).toBe(
      "https://host.test/app/.git/HEAD",
    );
  });
});
