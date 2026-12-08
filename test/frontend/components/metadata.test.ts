import { describe, expect, it } from "vitest";

import {
  METADATA_FILES,
  parseGitConfig,
} from "../../../packages/frontend/src/components/metadataModel";

describe("METADATA_FILES", () => {
  it("covers the raw git metadata files from spec §7", () => {
    const paths = METADATA_FILES.map((f) => f.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        ".git/HEAD",
        ".git/config",
        ".git/index",
        ".git/packed-refs",
        ".git/description",
        ".git/info/refs",
        ".git/logs/HEAD",
      ]),
    );
  });
});

describe("parseGitConfig", () => {
  it("parses sections, subsections and key/value pairs", () => {
    const text = [
      "[core]",
      "\trepositoryformatversion = 0",
      "\tbare = false",
      '[remote "origin"]',
      "\turl = https://example.test/repo.git",
      "\tfetch = +refs/heads/*:refs/remotes/origin/*",
    ].join("\n");

    const sections = parseGitConfig(text);
    expect(sections).toHaveLength(2);
    expect(sections[0]).toEqual({
      name: "core",
      entries: [
        { key: "repositoryformatversion", value: "0" },
        { key: "bare", value: "false" },
      ],
    });
    expect(sections[1]!.name).toBe('remote "origin"');
    expect(sections[1]!.entries[0]).toEqual({
      key: "url",
      value: "https://example.test/repo.git",
    });
  });

  it("ignores comments and blank lines", () => {
    const text = ["# a comment", "", "[core]", "; another", "  bare = true", ""].join("\n");
    const sections = parseGitConfig(text);
    expect(sections).toEqual([{ name: "core", entries: [{ key: "bare", value: "true" }] }]);
  });

  it("returns an empty list for empty input", () => {
    expect(parseGitConfig("")).toEqual([]);
  });
});
