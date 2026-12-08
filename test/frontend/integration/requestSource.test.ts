import { describe, expect, it } from "vitest";

import {
  buildObjectRequestRaw,
  buildRawRequest,
  connectionInfoFor,
  deriveAuthTemplate,
  deriveGitBaseUrl,
  parseRawHeaders,
} from "../../../packages/frontend/src/integration/requestSource";

describe("deriveGitBaseUrl", () => {
  it("roots at the origin for an ordinary request", () => {
    expect(deriveGitBaseUrl({ host: "example.test", port: 443, isTls: true, path: "/app/login" })).toBe(
      "https://example.test/.git/",
    );
  });

  it("keeps a non-default port", () => {
    expect(deriveGitBaseUrl({ host: "example.test", port: 8080, isTls: false, path: "/" })).toBe(
      "http://example.test:8080/.git/",
    );
  });

  it("preserves a subpath when the request already points inside .git", () => {
    expect(
      deriveGitBaseUrl({ host: "h.test", port: 443, isTls: true, path: "/sub/.git/config" }),
    ).toBe("https://h.test/sub/.git/");
  });
});

describe("parseRawHeaders + deriveAuthTemplate", () => {
  const raw =
    "GET /app HTTP/1.1\r\nHost: h.test\r\nAuthorization: Bearer xyz\r\nCookie: sid=1\r\nAccept: */*\r\n\r\nbody";

  it("parses headers and keeps only credential headers", () => {
    const headers = parseRawHeaders(raw);
    expect(headers["Authorization"]).toBe("Bearer xyz");
    expect(headers["Accept"]).toBe("*/*");
    const auth = deriveAuthTemplate(headers)!;
    expect(auth.headers).toEqual({ Authorization: "Bearer xyz", Cookie: "sid=1" });
  });

  it("returns undefined when there are no credential headers", () => {
    expect(deriveAuthTemplate({ Accept: "*/*" })).toBeUndefined();
  });
});

describe("connectionInfoFor", () => {
  it("fills default ports from the scheme", () => {
    expect(connectionInfoFor("https://h.test/.git/")).toEqual({ host: "h.test", port: 443, isTLS: true });
    expect(connectionInfoFor("http://h.test:8080/.git/")).toEqual({
      host: "h.test",
      port: 8080,
      isTLS: false,
    });
  });
});

describe("buildObjectRequestRaw", () => {
  it("builds a raw GET for an object path with credential headers", () => {
    const raw = buildObjectRequestRaw(
      "https://h.test/.git/",
      "objects/ab/cdef",
      { headers: { Cookie: "sid=1" } },
    );
    expect(raw.startsWith("GET /.git/objects/ab/cdef HTTP/1.1\r\n")).toBe(true);
    expect(raw).toContain("Host: h.test\r\n");
    expect(raw).toContain("Cookie: sid=1\r\n");
    expect(raw.endsWith("\r\n\r\n")).toBe(true);
  });

  it("builds a raw GET from a full object URL (log-row Replay)", () => {
    const raw = buildRawRequest("https://h.test/.git/objects/pack/pack-abc.pack");
    expect(raw.startsWith("GET /.git/objects/pack/pack-abc.pack HTTP/1.1\r\n")).toBe(true);
    expect(raw).toContain("Host: h.test\r\n");
  });
});
