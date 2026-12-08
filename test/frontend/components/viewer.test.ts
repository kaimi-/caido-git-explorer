import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  decodeText,
  hexRows,
  isBinary,
} from "../../../packages/frontend/src/git/bytes";

const src = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../packages/frontend/src/${rel}`, import.meta.url)), "utf8");

describe("isBinary", () => {
  it("is true for bytes containing NUL or invalid UTF-8", () => {
    expect(isBinary(Uint8Array.from([0x48, 0x00, 0x49]))).toBe(true); // NUL
    expect(isBinary(Uint8Array.from([0xff, 0xfe, 0x00, 0x01]))).toBe(true);
    // The fixture pattern: bytes 0..255 (byte 0 is NUL).
    const logo = new Uint8Array(512);
    for (let i = 0; i < logo.length; i++) logo[i] = i % 256;
    expect(isBinary(logo)).toBe(true);
  });

  it("is false for UTF-8 source text", () => {
    expect(isBinary(new TextEncoder().encode("export const x = 1;\n"))).toBe(false);
    expect(isBinary(new TextEncoder().encode("café ☕ — déjà\n"))).toBe(false);
    expect(isBinary(new Uint8Array(0))).toBe(false); // empty = text
  });
});

describe("decodeText", () => {
  it("decodes UTF-8 including multibyte characters", () => {
    const bytes = new TextEncoder().encode("héllo\nworld");
    expect(decodeText(bytes)).toBe("héllo\nworld");
  });
});

describe("hexRows", () => {
  it("formats 16-byte rows with offset, hex, and printable ascii", () => {
    const bytes = Uint8Array.from([0x48, 0x69, 0x00, 0x7f, 0x41]); // "Hi",NUL,DEL,"A"
    const rows = hexRows(bytes);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.offset).toBe("00000000");
    expect(rows[0]!.hex).toBe("48 69 00 7f 41");
    expect(rows[0]!.ascii).toBe("Hi..A"); // NUL and DEL render as '.'
    expect(hexRows(new Uint8Array(0))).toEqual([]);
  });

  it("splits into multiple rows at the row width", () => {
    const bytes = new Uint8Array(20).fill(0x61);
    const rows = hexRows(bytes, 16);
    expect(rows).toHaveLength(2);
    expect(rows[1]!.offset).toBe("00000010");
    expect(rows[1]!.ascii).toBe("aaaa");
  });
});

describe("viewer injection safety", () => {
  it("renders content as text nodes only (no v-html / innerHTML)", () => {
    for (const file of [
      "components/Viewer.vue",
      "components/HexView.vue",
      "components/Metadata.vue",
      "components/SourceView.vue",
      "components/DiffView.vue",
      "components/FileHistoryDialog.vue",
      "components/History.vue",
    ]) {
      const text = src(file);
      expect(text).not.toMatch(/v-html/);
      expect(text).not.toMatch(/innerHTML/);
    }
  });
});
