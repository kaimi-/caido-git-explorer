import { inject } from "vitest";

// Runs in each test file's context before its tests: os.tmpdir() reads these
// variables on every call, so all mkdtemp(join(tmpdir(), ...)) calls land in
// the per-run root created (and later deleted) by tmpRoot.global.ts.
const root = inject("tmpRoot");
process.env.TMPDIR = root;
process.env.TMP = root;
process.env.TEMP = root;
