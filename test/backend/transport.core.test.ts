import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTransport } from "../../packages/backend/src/transport";
import { fakeSend } from "../fixtures/fakeSend";
import { generateFixtures } from "../fixtures/generate";
import { startServer, type FixtureServer } from "../fixtures/server";

let root: string;
let server: FixtureServer;
let transport: ReturnType<typeof createTransport>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-tcore-"));
  await generateFixtures(root);
  server = await startServer({ root: join(root, "loose") });
  transport = createTransport(fakeSend(), { maxResponseBytes: 50_000_000 });
}, 120_000);

afterAll(async () => {
  await server.stop();
});

describe("transport core (fetchPath over RawSend)", () => {
  it("fetches an existing path with a 200 and its bytes", async () => {
    const r = await transport.fetchPath(server.url, ".git/HEAD");
    expect(r.status).toBe(200);
    expect(r.bytes).not.toBeNull();
    expect(new TextDecoder().decode(r.bytes!)).toMatch(/^ref:/);
    expect(r.byteLength).toBeGreaterThan(0);
    expect(r.fromRange).toBe(false);
  });

  it("reports a missing path as 404 with a null body", async () => {
    const r = await transport.fetchPath(server.url, ".git/does-not-exist");
    expect(r.status).toBe(404);
    expect(r.bytes).toBeNull();
    expect(r.byteLength).toBe(0);
  });
});
