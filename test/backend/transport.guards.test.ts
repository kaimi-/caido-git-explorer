import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { normalizeAuth } from "../../packages/backend/src/auth";
import { createTransport } from "../../packages/backend/src/transport";
import { fakeSend } from "../fixtures/fakeSend";
import { generateFixtures } from "../fixtures/generate";
import { startServer, type FixtureServer } from "../fixtures/server";

let root: string;
const servers: FixtureServer[] = [];
const transport = createTransport(fakeSend(), { maxResponseBytes: 50_000_000 });

async function serve(opts: Parameters<typeof startServer>[0]): Promise<FixtureServer> {
  const s = await startServer(opts);
  servers.push(s);
  return s;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "gix-guards-"));
  await generateFixtures(root);
}, 120_000);

afterAll(async () => {
  await Promise.all(servers.map((s) => s.stop()));
});

describe("transport guards", () => {
  it("rejects an HTML masquerade (error page) as not-an-object", async () => {
    const s = await serve({ root: join(root, "loose"), htmlCatchAll: true });
    const r = await transport.fetchPath(s.url, ".git/objects/zz/not-real");
    expect(r.notAnObject).toBe(true);
    expect(r.bytes).toBeUndefined();
    expect(r.status).toBe(200); // the masquerade's own status
  });

  it("follows a same-origin redirect exactly once", async () => {
    const s = await serve({
      root: join(root, "loose"),
      locationFor: (p) => (p === "/.git/HEAD-redir" ? "/.git/HEAD" : null),
    });
    const r = await transport.fetchPath(s.url, ".git/HEAD-redir");
    expect(r.status).toBe(200);
    expect(new TextDecoder().decode(r.bytes!)).toMatch(/^ref:/);
    const paths = s.requests().map((x) => x.path);
    expect(paths).toEqual(["/.git/HEAD-redir", "/.git/HEAD"]);
  });

  it("does not follow a cross-origin redirect", async () => {
    const s = await serve({ root: join(root, "loose"), redirectCrossOrigin: "/.git" });
    const r = await transport.fetchPath(s.url, ".git/HEAD");
    expect(r.notAnObject).toBe(true);
    expect(r.bytes).toBeUndefined();
    expect(s.otherRequests()).toHaveLength(0);
  });

  it("[Review Focus #2] never forwards auth across a cross-origin redirect", async () => {
    const s = await serve({
      root: join(root, "loose"),
      auth: { header: "authorization", value: "Bearer secret" },
      redirectCrossOrigin: "/.git",
    });
    const auth = normalizeAuth({ headers: { authorization: "Bearer secret" } }, s.url);
    const r = await transport.fetchPath(s.url, ".git/HEAD", { auth });

    expect(r.notAnObject).toBe(true);
    // Auth WAS sent to the same-origin target (it passed the auth gate to reach the 302)...
    expect(s.requests().some((x) => x.authorization === "Bearer secret")).toBe(true);
    // ...but the cross-origin target received no request at all, so no leak.
    expect(s.otherRequests()).toHaveLength(0);
    expect(s.otherRequests().some((x) => x.authorization)).toBe(false);
  });
});
