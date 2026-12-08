import { describe, expect, it } from "vitest";

import {
  connectDisabled,
  headSummary,
  normalizeBaseUrl,
  shortOid,
  statusChip,
} from "../../../packages/frontend/src/components/toolbarModel";

describe("normalizeBaseUrl", () => {
  it("coerces any site/base input to a `.git/` base", () => {
    expect(normalizeBaseUrl("https://x.test")).toBe("https://x.test/.git/");
    expect(normalizeBaseUrl("https://x.test/")).toBe("https://x.test/.git/");
    expect(normalizeBaseUrl("https://x.test/.git")).toBe("https://x.test/.git/");
    expect(normalizeBaseUrl("https://x.test/.git/")).toBe("https://x.test/.git/");
    expect(normalizeBaseUrl("https://x.test/app")).toBe("https://x.test/app/.git/");
    expect(normalizeBaseUrl("  https://x.test/app/.git/  ")).toBe("https://x.test/app/.git/");
  });
  it("collapses '.' / '..' / redundant-slash segments (no /./ leaks into the base)", () => {
    expect(normalizeBaseUrl("https://x.test/test/.")).toBe("https://x.test/test/.git/");
    expect(normalizeBaseUrl("https://x.test/test/./")).toBe("https://x.test/test/.git/");
    expect(normalizeBaseUrl("https://x.test/a/b/../")).toBe("https://x.test/a/.git/");
    expect(normalizeBaseUrl("https://x.test//app//")).toBe("https://x.test/app/.git/");
  });
  it("leaves a non-URL string best-effort rather than throwing", () => {
    expect(normalizeBaseUrl("not a url")).toBe("not a url/.git/");
  });
  it("returns empty for blank input", () => {
    expect(normalizeBaseUrl("")).toBe("");
    expect(normalizeBaseUrl("   ")).toBe("");
  });
});

describe("shortOid", () => {
  it("truncates to 7 chars by default", () => {
    expect(shortOid("0123456789abcdef")).toBe("0123456");
    expect(shortOid(undefined)).toBe("");
    expect(shortOid("abc")).toBe("abc");
  });
});

describe("connectDisabled", () => {
  it("is disabled while connecting or when the URL is not valid http(s)", () => {
    expect(connectDisabled("connecting", "https://x.test")).toBe(true);
    expect(connectDisabled("disconnected", "")).toBe(true);
    expect(connectDisabled("disconnected", "not a url")).toBe(true);
    expect(connectDisabled("disconnected", "ftp://x.test")).toBe(true);
    expect(connectDisabled("disconnected", "https://x.test")).toBe(false);
    expect(connectDisabled("connected", "https://x.test")).toBe(false);
  });
});

describe("statusChip", () => {
  it("maps each connection status to a label and severity", () => {
    expect(statusChip({ status: "disconnected" }).severity).toBe("secondary");
    expect(statusChip({ status: "connecting" }).label).toMatch(/connect/i);
    expect(statusChip({ status: "connected" }).severity).toBe("success");
    expect(statusChip({ status: "error", message: "boom" }).severity).toBe("danger");
    expect(statusChip({ status: "error", message: "boom" }).label).toContain("boom");
  });
});

describe("headSummary", () => {
  it("shows the ref name and short oid when connected", () => {
    expect(
      headSummary({ headRef: "refs/heads/main", headOid: "0123456789", objectFormat: "sha1" }),
    ).toEqual({ ref: "main", shortOid: "0123456" });
    expect(
      headSummary({ headRef: undefined, headOid: "0123456789", objectFormat: "sha1" }),
    ).toEqual({ ref: "(detached)", shortOid: "0123456" });
    expect(headSummary(undefined)).toBeUndefined();
  });
});
