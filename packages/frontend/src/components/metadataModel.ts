/**
 * Raw git-metadata viewer model (spec §7). Lists the metadata files worth
 * inspecting and parses `config` into a structured form. Parsing logic is pure
 * and unit-tested; the `.vue` renders raw vs. structured representations.
 */
export type MetadataFileDef = { path: string; label: string; binary?: boolean };

export const METADATA_FILES: MetadataFileDef[] = [
  { path: ".git/HEAD", label: "HEAD" },
  { path: ".git/config", label: "config" },
  { path: ".git/index", label: "index", binary: true },
  { path: ".git/packed-refs", label: "packed-refs" },
  { path: ".git/description", label: "description" },
  { path: ".git/info/refs", label: "info/refs" },
  { path: ".git/logs/HEAD", label: "logs/HEAD" },
];

export type ConfigEntry = { key: string; value: string };
export type ConfigSection = { name: string; entries: ConfigEntry[] };

/**
 * Parse git's INI-like config into sections. A header line `[name]` (or
 * `[section "sub"]`) opens a section; `key = value` lines add entries. Comment
 * lines (`#`/`;`) and blanks are ignored.
 */
export function parseGitConfig(text: string): ConfigSection[] {
  const sections: ConfigSection[] = [];
  let current: ConfigSection | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      current = { name: header[1]!.trim(), entries: [] };
      sections.push(current);
      continue;
    }
    const eq = line.indexOf("=");
    if (eq >= 0 && current) {
      current.entries.push({
        key: line.slice(0, eq).trim(),
        value: line.slice(eq + 1).trim(),
      });
    } else if (current) {
      // A bare key with no value is a boolean-true flag in git config.
      current.entries.push({ key: line, value: "true" });
    }
  }
  return sections;
}
