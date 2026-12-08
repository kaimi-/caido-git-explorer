import { ResourceLimitError } from "./limits";

/**
 * A line-level unified diff, dependency-free. Rows are emitted in file order:
 * `ctx` for lines common to both sides, `del` for lines only in A, `add` for
 * lines only in B. Line numbers are 1-based on the side where the line exists.
 */
export type DiffRow = {
  type: "ctx" | "del" | "add";
  text: string;
  aLine: number | undefined;
  bLine: number | undefined;
};

function splitLines(s: string): string[] {
  // Drop a single trailing newline so "a\n" is one line, not ["a", ""].
  const body = s.endsWith("\n") ? s.slice(0, -1) : s;
  return body.length === 0 ? [] : body.split("\n");
}

/**
 * Compute a line diff via an LCS table. `maxCells` caps the a×b table so a diff
 * of two large unrelated files cannot exhaust memory/CPU — over the cap it
 * throws rather than silently truncating.
 */
export function lineDiff(
  a: string,
  b: string,
  maxCells = 4_000_000,
): DiffRow[] {
  const A = splitLines(a);
  const B = splitLines(b);
  const n = A.length;
  const m = B.length;
  if ((n + 1) * (m + 1) > maxCells) {
    throw new ResourceLimitError("diff too large to compute inline");
  }

  // LCS length table.
  const lcs: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] =
        A[i] === B[j]
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }

  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      rows.push({ type: "ctx", text: A[i]!, aLine: i + 1, bLine: j + 1 });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      rows.push({ type: "del", text: A[i]!, aLine: i + 1, bLine: undefined });
      i++;
    } else {
      rows.push({ type: "add", text: B[j]!, aLine: undefined, bLine: j + 1 });
      j++;
    }
  }
  while (i < n) {
    rows.push({ type: "del", text: A[i]!, aLine: i + 1, bLine: undefined });
    i++;
  }
  while (j < m) {
    rows.push({ type: "add", text: B[j]!, aLine: undefined, bLine: j + 1 });
    j++;
  }
  return rows;
}
