/**
 * Dev helper: generate every fixture and serve them under one base URL, with
 * directory listing and HTTP Range enabled. Used for the live-Caido
 * checkpoints — point the plugin at e.g. `<base>/loose/`.
 *
 *   pnpm fixtures:serve
 *
 * Set GIX_FIXTURE_DIR to reuse/inspect a directory; otherwise a temp dir is used
 * and removed again on Ctrl+C.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FIXTURE_NAMES, generateFixtures } from "./generate";
import { startServer } from "./server";

async function main() {
  const ownDir = process.env.GIX_FIXTURE_DIR === undefined;
  const root = process.env.GIX_FIXTURE_DIR ?? mkdtempSync(join(tmpdir(), "gix-serve-"));
  process.stdout.write(`Generating fixtures in ${root} ...\n`);
  await generateFixtures(root);
  const port = process.env.GIX_FIXTURE_PORT ? Number(process.env.GIX_FIXTURE_PORT) : 8099;
  const server = await startServer({ root, directoryListing: true, range: true, port });
  process.stdout.write(`\nFixture server listening at ${server.url}\n`);
  process.stdout.write(`Connectable .git bases:\n`);
  for (const name of FIXTURE_NAMES) {
    process.stdout.write(`  ${server.url}/${name}/\n`);
  }
  process.stdout.write(`\nPress Ctrl+C to stop.\n`);
  const shutdown = () => {
    void server.stop().then(() => {
      if (ownDir) rmSync(root, { recursive: true, force: true });
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
