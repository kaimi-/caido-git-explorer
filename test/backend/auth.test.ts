import { describe, expect, it } from "vitest";

import {
  hashAuth,
  normalizeAuth,
  sameOrigin,
  stripIfCrossOrigin,
} from "../../packages/backend/src/auth";

describe("sameOrigin", () => {
  it("matches scheme + host + port", () => {
    expect(sameOrigin("https://h.test/a", "https://h.test/b/c")).toBe(true);
    expect(sameOrigin("https://h.test:443/a", "https://h.test/b")).toBe(true);
  });
  it("differs on port, host, or scheme", () => {
    expect(sameOrigin("http://h.test:8080/a", "http://h.test/a")).toBe(false);
    expect(sameOrigin("https://a.test/x", "https://b.test/x")).toBe(false);
    expect(sameOrigin("http://h.test/x", "https://h.test/x")).toBe(false);
  });
});

describe("normalizeAuth", () => {
  it("lowercases header names and records the base origin", () => {
    const a = normalizeAuth({ headers: { Authorization: "Bearer x" } }, "https://h.test/.git/");
    expect(a.origin).toBe("https://h.test");
    expect(a.headers).toEqual({ authorization: "Bearer x" });
  });
  it("yields empty headers for an undefined template", () => {
    const a = normalizeAuth(undefined, "https://h.test/app/.git/");
    expect(a.headers).toEqual({});
    expect(a.origin).toBe("https://h.test");
  });
});

describe("stripIfCrossOrigin", () => {
  const auth = normalizeAuth({ headers: { authorization: "Bearer x" } }, "https://h.test/.git/");
  it("keeps headers for a same-origin target", () => {
    expect(stripIfCrossOrigin(auth, "https://h.test/.git/HEAD")).toEqual({ authorization: "Bearer x" });
  });
  it("drops all headers for a cross-origin target", () => {
    expect(stripIfCrossOrigin(auth, "https://evil.test/.git/HEAD")).toEqual({});
    expect(stripIfCrossOrigin(auth, "https://h.test:9/.git/HEAD")).toEqual({});
  });
  it("returns empty for undefined auth", () => {
    expect(stripIfCrossOrigin(undefined, "https://h.test/x")).toEqual({});
  });
});

describe("hashAuth", () => {
  it("is deterministic and separates distinct auth contexts", () => {
    const a = normalizeAuth({ headers: { authorization: "Bearer x" } }, "https://h.test/");
    const aSame = normalizeAuth({ headers: { authorization: "Bearer x" } }, "https://h.test/");
    const bDiffHeader = normalizeAuth({ headers: { authorization: "Bearer y" } }, "https://h.test/");
    const cDiffOrigin = normalizeAuth({ headers: { authorization: "Bearer x" } }, "https://other.test/");
    expect(hashAuth(a)).toBe(hashAuth(aSame));
    expect(hashAuth(a)).not.toBe(hashAuth(bDiffHeader));
    expect(hashAuth(a)).not.toBe(hashAuth(cDiffOrigin));
    expect(hashAuth(undefined)).toMatch(/^[0-9a-f]{8}$/);
  });
});
