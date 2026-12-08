import { describe, expect, it } from "vitest";

import {
  availableViews,
  downloadName,
  languageFor,
  prettyJson,
} from "../../../packages/frontend/src/components/viewerModel";

describe("availableViews", () => {
  it("offers source/raw/hex/json for text, hex/raw for binary", () => {
    expect(availableViews(false)).toEqual(["source", "raw", "hex", "json"]);
    expect(availableViews(true)).toEqual(["hex", "raw"]);
  });
});

describe("prettyJson", () => {
  it("pretty-prints valid JSON", () => {
    const r = prettyJson('{"b":2,"a":[1,2]}');
    expect(r.ok).toBe(true);
    expect(r.text).toBe('{\n  "b": 2,\n  "a": [\n    1,\n    2\n  ]\n}');
  });

  it("falls back to the original text on invalid JSON", () => {
    const r = prettyJson("{not json}");
    expect(r.ok).toBe(false);
    expect(r.text).toBe("{not json}");
  });
});

describe("downloadName", () => {
  it("takes the basename, with a safe default", () => {
    expect(downloadName("src/dir/app.ts")).toBe("app.ts");
    expect(downloadName("README.md")).toBe("README.md");
    expect(downloadName("")).toBe("download");
  });
});

describe("languageFor", () => {
  it("maps known extensions and defaults unknown to text", () => {
    expect(languageFor("a/b.ts")).toBe("javascript");
    expect(languageFor("x.JSON")).toBe("json");
    expect(languageFor("page.html")).toBe("html");
    expect(languageFor("style.css")).toBe("css");
    expect(languageFor("script.py")).toBe("python");
    expect(languageFor("notes.md")).toBe("markdown");
    expect(languageFor("data.bin")).toBe("text");
    expect(languageFor("LICENSE")).toBe("text");
  });
});
