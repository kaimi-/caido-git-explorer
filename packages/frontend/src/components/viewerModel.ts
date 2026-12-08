/**
 * Pure helpers for the file viewer: which views are offered, JSON
 * pretty-printing, the download filename, and the CodeMirror language chosen by
 * file extension. Kept out of the `.vue` so they are unit-tested; the component
 * is a thin binding.
 */
export type ViewMode = "source" | "raw" | "hex" | "json";

/** Views offered for a blob. Binary blobs only get hex + raw bytes. */
export function availableViews(binary: boolean): ViewMode[] {
  return binary ? ["hex", "raw"] : ["source", "raw", "hex", "json"];
}

/** Pretty-print JSON; on invalid input fall back to the original text. */
export function prettyJson(text: string): { ok: boolean; text: string } {
  try {
    return { ok: true, text: JSON.stringify(JSON.parse(text), null, 2) };
  } catch {
    return { ok: false, text };
  }
}

/** The basename to use for a downloaded file. */
export function downloadName(path: string): string {
  const base = path.split("/").pop();
  return base !== undefined && base.length > 0 ? base : "download";
}

/** Curated extension → CodeMirror language id. Unknown → "text". */
const LANGUAGE_BY_EXT: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "javascript",
  tsx: "javascript",
  json: "json",
  html: "html",
  htm: "html",
  vue: "html",
  xml: "html",
  svg: "html",
  css: "css",
  scss: "css",
  less: "css",
  py: "python",
  md: "markdown",
  markdown: "markdown",
};

export function languageFor(path: string): string {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return "text";
  return LANGUAGE_BY_EXT[path.slice(dot + 1).toLowerCase()] ?? "text";
}
