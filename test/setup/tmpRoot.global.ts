import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { GlobalSetupContext } from "vitest/node";

/**
 * One temp directory per test run. Every fixture the suite creates goes under
 * it (see tmpRoot.ts), and teardown removes the lot, so runs never accumulate
 * fixture repos in /tmp.
 */
export default function setup({ provide }: GlobalSetupContext): () => void {
  const root = mkdtempSync(join(tmpdir(), "gix-run-"));
  provide("tmpRoot", root);
  return () => rmSync(root, { recursive: true, force: true });
}

declare module "vitest" {
  export interface ProvidedContext {
    tmpRoot: string;
  }
}
