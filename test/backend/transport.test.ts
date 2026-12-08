import { describe, expect, it } from "vitest";

import { resolveUrl, toFetchResult } from "../../packages/backend/src/transport";
import { b64ToBytes } from "../../packages/backend/src/util/bytes";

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

  it("collapses a '.' path segment in the base (no /./ in the request URL)", () => {
    // Reported in the field: a base ending in '/.' or '/./' produced
    // https://host/test/./.git/HEAD. The resolved URL must be dot-normalized.
    expect(resolveUrl("https://host.test/test/.", ".git/HEAD")).toBe(
      "https://host.test/test/.git/HEAD",
    );
    expect(resolveUrl("https://host.test/test/./.git/", ".git/HEAD")).toBe(
      "https://host.test/test/.git/HEAD",
    );
  });
});

describe("toFetchResult", () => {
  const body = new TextEncoder().encode("hello");

  it("returns the body for a 200 response", () => {
    const r = toFetchResult(200, body, false);
    expect(r.b64).toBeDefined();
    expect(Array.from(b64ToBytes(r.b64!))).toEqual(Array.from(body));
    expect(r.byteLength).toBe(5);
    expect(r.status).toBe(200);
    expect(r.fromRange).toBe(false);
  });

  it("returns the body for a 206 partial response and marks fromRange", () => {
    const r = toFetchResult(206, body, true);
    expect(r.b64).toBeDefined();
    expect(r.fromRange).toBe(true);
  });

  it("treats a 404 error page as not-found (no body)", () => {
    const html = new TextEncoder().encode("<html><body>not found</body></html>");
    const r = toFetchResult(404, html, false);
    expect(r.b64).toBeUndefined();
    expect(r.byteLength).toBe(0);
    expect(r.status).toBe(404);
  });

  it("treats 403 / 500 / 302 as not-found (no body)", () => {
    for (const status of [403, 410, 500, 302]) {
      const r = toFetchResult(status, body, false);
      expect(r.b64, `status ${status}`).toBeUndefined();
      expect(r.byteLength, `status ${status}`).toBe(0);
    }
  });

  it("returns no body for a 200 with an empty body", () => {
    const r = toFetchResult(200, new Uint8Array(0), false);
    expect(r.b64).toBeUndefined();
    expect(r.byteLength).toBe(0);
  });
});
