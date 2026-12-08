import { describe, expect, it } from "vitest";

import type { ConnectInfo, TreeEntry } from "../../../packages/frontend/src/git/engine";
import {
  createRepoStore,
  type RepoBackend,
  type StoreEngine,
} from "../../../packages/frontend/src/state/repo";

const enc = (s: string) => new TextEncoder().encode(s);

/** A scripted engine that records which trees/blobs were asked for. */
function fakeEngine() {
  const trees: Record<string, TreeEntry[]> = {
    troot: [
      { mode: "100644", path: "README.md", oid: "bread", type: "blob" },
      { mode: "040000", path: "src", oid: "tsrc", type: "tree" },
    ],
    tsrc: [
      { mode: "100644", path: "index.ts", oid: "bindex", type: "blob" },
      { mode: "100644", path: "bad", oid: "bbad", type: "blob" },
    ],
  };
  const blobs: Record<string, Uint8Array> = {
    bread: enc("# readme\n"),
    bindex: enc("export const x = 1;\n"),
  };
  const treeReads: string[] = [];
  const blobReads: string[] = [];
  const engine: StoreEngine = {
    async connect(): Promise<ConnectInfo> {
      return { headRef: "refs/heads/main", headOid: "c1", objectFormat: "sha1" };
    },
    async listRefs() {
      return { branches: ["main"], tags: [], head: "refs/heads/main" };
    },
    async resolveRef() {
      return "c1";
    },
    async readCommit() {
      return { tree: "troot" };
    },
    async readTree(oid: string) {
      treeReads.push(oid);
      const t = trees[oid];
      if (!t) throw new Error(`no tree ${oid}`);
      return t;
    },
    async readBlob(oid: string) {
      blobReads.push(oid);
      const b = blobs[oid];
      if (!b) throw new Error(`object ${oid} unavailable`);
      return b;
    },
  };
  return { engine, treeReads, blobReads };
}

function fakeBackend(engine: StoreEngine): { backend: RepoBackend; cleared: string[] } {
  const cleared: string[] = [];
  return {
    cleared,
    backend: {
      async connect() {
        return { repoId: "r1", engine };
      },
      async clearCache(repoId: string) {
        cleared.push(repoId);
      },
    },
  };
}

describe("repo store", () => {
  it("connect populates repo, refs, and only the root tree (children not-retrieved)", async () => {
    const { engine, treeReads } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);

    await store.connect("https://host.test/.git/");

    expect(store.connection.value.status).toBe("connected");
    expect(store.repo.value?.headRef).toBe("refs/heads/main");
    expect(store.repo.value?.objectFormat).toBe("sha1");
    expect(store.refs.value.branches).toEqual(["main"]);

    // Only the root tree was read — no recursion into subdirectories.
    expect(treeReads).toEqual(["troot"]);
    expect(store.tree.get("README.md")?.availability).toBe("not-retrieved");
    expect(store.tree.get("src")?.type).toBe("tree");
    expect(store.tree.get("src")?.childrenLoaded).toBe(false);
    // children of src are not listed yet
    expect(store.tree.get("src/index.ts")).toBeUndefined();
  });

  it("expandDir loads exactly that directory's children, once", async () => {
    const { engine, treeReads } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    await store.expandDir("src");
    expect(treeReads).toEqual(["troot", "tsrc"]);
    expect(store.tree.get("src")?.childrenLoaded).toBe(true);
    expect(store.tree.get("src/index.ts")?.type).toBe("blob");

    // Re-expanding does not refetch (served from the store).
    await store.expandDir("src");
    expect(treeReads).toEqual(["troot", "tsrc"]);
  });

  it("openPath triggers exactly one blob read and sets openFile", async () => {
    const { engine, blobReads } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    await store.openPath("README.md");
    expect(blobReads).toEqual(["bread"]);
    expect(store.openFile.value?.path).toBe("README.md");
    expect(store.openFile.value?.oid).toBe("bread");
    expect(store.openFile.value?.bytes).not.toBeNull();
    expect(store.tree.get("README.md")?.availability).toBe("available");
  });

  it("a failing object is marked unavailable and does not throw", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");
    await store.expandDir("src");

    await expect(store.openPath("src/bad")).resolves.toBeUndefined();
    expect(store.tree.get("src/bad")?.availability).toBe("unavailable");
    expect(store.openFile.value?.status).toBe("unavailable");
  });

  it("clearCache delegates to the backend with the repoId", async () => {
    const { engine } = fakeEngine();
    const { backend, cleared } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");
    await store.clearCache();
    expect(cleared).toEqual(["r1"]);
  });

  it("logFetch appends a request-log row with the raw fetch fields", () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    store.logFetch({
      url: "https://host.test/.git/HEAD",
      status: 200,
      byteLength: 21,
      cacheHit: true,
      fromRange: false,
      durationMs: 2,
    });
    expect(store.requestLog.value).toHaveLength(1);
    expect(store.requestLog.value[0]!.status).toBe(200);
    expect(store.requestLog.value[0]!.cacheHit).toBe(true);
  });

  it("enriches log rows with the active user-action context", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");
    await store.openPath("README.md");
    store.logFetch({
      url: "https://host.test/.git/objects/ab/cd",
      status: 200,
      byteLength: 9,
      cacheHit: false,
      fromRange: false,
      durationMs: 1,
    });
    const row = store.requestLog.value.at(-1)!;
    expect(row.objectType).toBe("blob");
    expect(row.oid).toBe("bread");
    expect(row.logicalPath).toBe("README.md");
  });
});
