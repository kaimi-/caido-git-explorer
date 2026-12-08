import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTransport } from "../../packages/backend/src/transport";
import { fakeSend } from "../fixtures/fakeSend";
import { generateFixtures } from "../fixtures/generate";
import { startServer, type FixtureServer } from "../fixtures/server";

let root: string;
let ranged: FixtureServer;
let plain: FixtureServer;
let transport: ReturnType<typeof createTransport>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-trange-"));
  await generateFixtures(root);
  ranged = await startServer({ root: join(root, "loose"), range: true });
  plain = await startServer({ root: join(root, "loose"), range: false });
  transport = createTransport(fakeSend(), { maxResponseBytes: 50_000_000 });
}, 120_000);

afterAll(async () => {
  await Promise.all([ranged.stop(), plain.stop()]);
});

describe("transport range support", () => {
  it("returns a 206 partial slice on a Range-honoring server", async () => {
    const r = await transport.fetchPath(ranged.url, ".git/HEAD", { range: [0, 9] });
    expect(r.status).toBe(206);
    expect(r.fromRange).toBe(true);
    expect(r.bytes).not.toBeNull();
    expect(r.bytes!.length).toBe(10);
    expect(new TextDecoder().decode(r.bytes!)).toBe("ref: refs/");
  });

  it("falls back to a full 200 body when the server ignores Range", async () => {
    const r = await transport.fetchPath(plain.url, ".git/HEAD", { range: [0, 9] });
    expect(r.status).toBe(200);
    expect(r.fromRange).toBe(false);
    expect(r.bytes).not.toBeNull();
    expect(r.bytes!.length).toBeGreaterThan(10); // full HEAD, caller must tolerate
  });

  it("probeRange reports 206 support per server", async () => {
    expect(await transport.probeRange(ranged.url, ".git/HEAD")).toBe(true);
    expect(await transport.probeRange(plain.url, ".git/HEAD")).toBe(false);
  });
});
