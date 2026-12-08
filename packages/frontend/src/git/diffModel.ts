import { decodeText, isBinary } from "./bytes";
import { type DiffRow, lineDiff } from "./lineDiff";

/**
 * Diff two blob revisions. If either side is binary, report that instead of
 * decoding arbitrary bytes as text and diffing garbage.
 */
export type DiffResult = { binary: true } | { binary: false; rows: DiffRow[] };

export function computeDiff(a: Uint8Array, b: Uint8Array): DiffResult {
  if (isBinary(a) || isBinary(b)) return { binary: true };
  return { binary: false, rows: lineDiff(decodeText(a), decodeText(b)) };
}
