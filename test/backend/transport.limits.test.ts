import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTransport } from "../../packages/backend/src/transport";
import { fakeSend } from "../fixtures/fakeSend";
import { generateFixtures } from "../fixtures/generate";
import { startServer, type FixtureServer } from "../fixtures/server";

let root: string;
const servers: FixtureServer[] = [];

async function serve(opts: Parameters<typeof startServer>[0]): Promise<FixtureServer> {
  const s = await startServer(opts);
  servers.push(s);
  return s;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-limits-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  await Promise.all(servers.map((s) => s.stop()));
});

// .git/HEAD is 21 bytes ("ref: refs/heads/main\n").
describe("transport response caps", () => {
  it("rejects a response whose Content-Length exceeds the cap (not buffered)", async () => {
    const s = await serve({ root: join(root, "loose") });
    const t = createTransport(fakeSend(), { maxResponseBytes: 10 });
    const r = await t.fetchPath(s.url, ".git/HEAD");
    expect(r.bytes).toBeUndefined();
    expect(r.error).toBeTruthy();
    expect(r.byteLength).toBe(0);
  });

  it("aborts a response with no Content-Length that streams past the cap", async () => {
    const s = await serve({
      root: join(root, "loose"),
      omitContentLength: (p) => p === "/.git/HEAD",
    });
    const t = createTransport(fakeSend(), { maxResponseBytes: 10 });
    const r = await t.fetchPath(s.url, ".git/HEAD");
    expect(r.bytes).toBeUndefined();
    expect(r.error).toBeTruthy();
  });

  it("passes a response within the cap", async () => {
    const s = await serve({ root: join(root, "loose") });
    const t = createTransport(fakeSend(), { maxResponseBytes: 1_000_000 });
    const r = await t.fetchPath(s.url, ".git/HEAD");
    expect(r.bytes).toBeDefined();
    expect(r.error).toBeUndefined();
    expect(r.bytes!.length).toBe(21);
  });
});
