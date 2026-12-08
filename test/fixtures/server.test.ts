import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateFixtures } from "./generate";
import { startServer, type FixtureServer } from "./server";

let root: string;
const servers: FixtureServer[] = [];

async function serve(opts: Parameters<typeof startServer>[0]) {
  const s = await startServer(opts);
  servers.push(s);
  return s;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-srv-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  await Promise.all(servers.map((s) => s.stop()));
});

describe("fixture server", () => {
  it("serves .git/HEAD and records the request", async () => {
    const s = await serve({ root: join(root, "loose") });
    const res = await fetch(`${s.url}/.git/HEAD`);
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).toMatch(/^ref:/);
    const reqs = s.requests();
    expect(reqs).toHaveLength(1);
    expect(reqs[0]?.path).toBe("/.git/HEAD");
    s.reset();
    expect(s.requests()).toHaveLength(0);
  });

  it("ignores Range when range support is disabled (returns 200 full body)", async () => {
    const s = await serve({ root: join(root, "loose"), range: false });
    const full = await (await fetch(`${s.url}/.git/HEAD`)).text();
    const res = await fetch(`${s.url}/.git/HEAD`, {
      headers: { Range: "bytes=0-2" },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(full);
  });

  it("honors Range with 206 when range support is enabled", async () => {
    const s = await serve({ root: join(root, "loose"), range: true });
    const res = await fetch(`${s.url}/.git/HEAD`, {
      headers: { Range: "bytes=0-2" },
    });
    expect(res.status).toBe(206);
    expect((await res.text()).length).toBe(3);
    expect(res.headers.get("content-range")).toMatch(/^bytes 0-2\//);
  });

  it("requires the configured auth header", async () => {
    const s = await serve({
      root: join(root, "loose"),
      auth: { header: "authorization", value: "Bearer secret" },
    });
    expect((await fetch(`${s.url}/.git/HEAD`)).status).toBe(401);
    const ok = await fetch(`${s.url}/.git/HEAD`, {
      headers: { Authorization: "Bearer secret" },
    });
    expect(ok.status).toBe(200);
  });

  it("404s directories when directory listing is disabled", async () => {
    const s = await serve({ root: join(root, "loose"), directoryListing: false });
    expect((await fetch(`${s.url}/.git/`)).status).toBe(404);
  });
});
