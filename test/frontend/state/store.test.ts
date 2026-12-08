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
    // Two revisions of README.md, keyed by their commit oid (the fake resolves
    // readBlob(commitOid, path) straight to the blob, as the real engine would).
    cA: enc("line1\nline2\n"),
    cB: enc("line1\nline2\nline3\n"),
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
    async readTag() {
      throw new Error("not a tag");
    },
    async readTree(oid: string) {
      treeReads.push(oid);
      const t = trees[oid];
      if (!t) throw new Error(`no tree ${oid}`);
      return t;
    },
    async readBlob(oid: string, _filepath?: string) {
      blobReads.push(oid);
      const b = blobs[oid];
      if (!b) throw new Error(`object ${oid} unavailable`);
      return b;
    },
    async fileHistory(_ref: string, _filepath: string, depth: number) {
      const commits = ["cB", "cA"].map((oid) => ({
        oid,
        tree: "troot",
        parents: [] as string[],
        author: { name: "A", email: "a@x", timestamp: 1, timezoneOffset: 0 },
        committer: { name: "A", email: "a@x", timestamp: 1, timezoneOffset: 0 },
        message: `touch ${oid}`,
      }));
      return commits.slice(0, depth);
    },
    async log(_ref: string, depth: number) {
      const commits = [
        {
          oid: "c1",
          tree: "troot",
          parents: [] as string[],
          author: { name: "A", email: "a@x", timestamp: 1, timezoneOffset: 0 },
          committer: { name: "A", email: "a@x", timestamp: 1, timezoneOffset: 0 },
          message: "init",
        },
      ];
      return commits.slice(0, depth);
    },
    async readIndexEntries() {
      return [];
    },
    async readReflog(logPath: string) {
      if (logPath !== "logs/HEAD") return [];
      return [
        { oldOid: "0".repeat(40), newOid: "a".repeat(40), name: "A", email: "a@x", timestamp: 1, timezone: "+0000", message: "commit: first" },
        { oldOid: "a".repeat(40), newOid: "c1", name: "A", email: "a@x", timestamp: 2, timezone: "+0000", message: "commit: second" },
      ];
    },
    async readGitFile(path: string) {
      const files: Record<string, Uint8Array> = {
        ".git/HEAD": enc("ref: refs/heads/main\n"),
        ".git/config": enc("[core]\n\tbare = false\n"),
        ".git/index": Uint8Array.from([0x44, 0x49, 0x00, 0x52]),
      };
      const b = files[path];
      return b ? { bytes: b, status: 200 } : { bytes: undefined, status: 404 };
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
    expect(store.openFile.value?.bytes).toBeDefined();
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

  it("loadHistory populates the commit list", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");
    await store.loadHistory();
    expect(store.history.value).toHaveLength(1);
    expect(store.history.value[0]!.message).toBe("init");
    expect(store.historyDone.value).toBe(true);
  });

  it("loadMetadata decodes text files and parses config", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");
    await store.loadMetadata();

    const byPath = Object.fromEntries(store.metadata.value.map((m) => [m.path, m]));
    expect(byPath[".git/HEAD"]!.text).toMatch(/^ref:/);
    expect(byPath[".git/config"]!.config?.[0]!.name).toBe("core");
    expect(byPath[".git/index"]!.binary).toBe(true);
    expect(byPath[".git/description"]!.status).toBe("unavailable");
  });

  it("export collects the whole tree and zips available files, skipping failures", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    const { files } = await store.collectExportFiles();
    expect(files.map((f) => f.path)).toEqual(["README.md", "src/index.ts", "src/bad"]);

    const result = await store.buildExportZip(files);
    expect(result.included).toBe(2); // README.md + src/index.ts
    expect(result.skipped).toEqual(["src/bad"]); // bbad has no blob
    expect(result.zip[0]).toBe(0x50); // 'P' — valid zip
    expect(result.zip[1]).toBe(0x4b); // 'K'
  });

  it("reconstructs the tree from the index when no commit resolves", async () => {
    const { engine } = fakeEngine();
    // Simulate a repo whose commit/tree objects are gone but index + blobs remain.
    const idxEngine: StoreEngine = {
      ...engine,
      async connect(): Promise<ConnectInfo> {
        return { headRef: undefined, headOid: undefined, objectFormat: "sha1" };
      },
      async resolveRef() {
        throw new Error("no refs");
      },
      async readCommit() {
        throw new Error("commit object missing");
      },
      async readIndexEntries() {
        return [
          { path: "README.md", oid: "bread", mode: "100644" },
          { path: "src/index.ts", oid: "bindex", mode: "100644" },
        ];
      },
      async readBlob(oid: string) {
        if (oid === "bread") return enc("# readme\n");
        if (oid === "bindex") return enc("export const x = 1;\n");
        throw new Error(`unavailable ${oid}`);
      },
    };
    const { backend } = fakeBackend(idxEngine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    expect(store.connection.value.status).toBe("connected");
    expect(store.reconstructedFromIndex.value).toBe(true);
    // Root shows README.md (blob) and src (synthesized dir), both source=index.
    expect(store.tree.get("README.md")?.source).toBe("index");
    expect(store.tree.get("src")?.type).toBe("tree");
    expect(store.tree.get("src")?.source).toBe("index");
    expect(store.tree.get("src/index.ts")?.source).toBe("index");

    // Opening a reconstructed file fetches its blob and shows it.
    await store.openPath("README.md");
    expect(store.openFile.value?.source).toBe("index");
    expect(new TextDecoder().decode(store.openFile.value!.bytes!)).toBe("# readme\n");
  });

  it("selectRef peels an annotated tag to its commit and re-roots the tree", async () => {
    const { engine, treeReads, blobReads } = fakeEngine();
    const tagEngine: StoreEngine = {
      ...engine,
      async resolveRef(ref: string) {
        return ref === "refs/tags/v1" ? "tagobj" : "c1";
      },
      async readCommit(oid: string) {
        if (oid === "tagobj") throw new Error("annotated tag, not a commit");
        if (oid === "c2") return { tree: "ttag" };
        return { tree: "troot" };
      },
      async readTag(oid: string) {
        if (oid === "tagobj") return { object: "c2", type: "commit" };
        throw new Error("not a tag");
      },
      async readTree(oid: string) {
        treeReads.push(oid);
        if (oid === "ttag") {
          return [{ mode: "100644", path: "TAGGED.md", oid: "btag", type: "blob" as const }];
        }
        return [{ mode: "100644", path: "README.md", oid: "bread", type: "blob" as const }];
      },
    };
    const { backend } = fakeBackend(tagEngine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    await store.selectRef("refs/tags/v1");
    expect(store.connection.value.status).toBe("connected");
    // Re-rooted at the tag's commit tree; no blobs fetched by switching refs.
    expect(store.tree.get("TAGGED.md")).toBeDefined();
    expect(store.tree.get("README.md")).toBeUndefined();
    expect(blobReads).toHaveLength(0);
  });

  it("loads a file's revision history and diffs two revisions", async () => {
    const { engine, blobReads } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    await store.loadFileHistory("README.md");
    expect(store.fileHistoryPath.value).toBe("README.md");
    expect(store.fileHistory.value.map((c) => c.oid)).toEqual(["cB", "cA"]);
    expect(blobReads).toHaveLength(0); // listing history fetches no blobs

    await store.showDiff("README.md", "cA", "cB");
    const d = store.diff.value!;
    expect(d.error).toBeUndefined();
    expect(d.result).toBeDefined();
    expect(blobReads).toEqual(["cA", "cB"]); // exactly the two revisions
    if (d.result && !d.result.binary) {
      expect(d.result.rows.some((r) => r.type === "add" && r.text === "line3")).toBe(true);
    }

    store.clearDiff();
    expect(store.diff.value).toBeUndefined();
    store.clearFileHistory();
    expect(store.fileHistoryPath.value).toBeUndefined();
  });

  it("caps an export by total bytes and marks it truncated", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    // bread = "# readme\n" (9 bytes), bindex = "export const x = 1;\n" (20 bytes).
    const res = await store.buildExportZip(
      [
        { path: "README.md", oid: "bread" },
        { path: "src/index.ts", oid: "bindex" },
      ],
      { maxBytes: 10 },
    );
    expect(res.included).toBe(1); // only the first blob fits under 10 bytes
    expect(res.truncated).toBe(true);
  });

  it("exposes a loading flag while metadata/history load, cleared when done", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    expect(store.metadataLoading.value).toBe(false);
    const mp = store.loadMetadata();
    expect(store.metadataLoading.value).toBe(true); // set synchronously, before awaits
    await mp;
    expect(store.metadataLoading.value).toBe(false);
    expect(store.metadata.value.length).toBeGreaterThan(0);

    const hp = store.loadHistory();
    expect(store.historyLoading.value).toBe(true);
    await hp;
    expect(store.historyLoading.value).toBe(false);
  });

  it("mines the reflog and labels recovered oids live vs historical", async () => {
    const { engine } = fakeEngine();
    const { backend } = fakeBackend(engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");

    await store.loadReflog();
    // Entries newest-first by timestamp.
    expect(store.reflog.value.map((r) => r.newOid)).toEqual(["c1", "a".repeat(40)]);
    // Distinct non-zero oids newest-first; c1 is the current tip (live), a* only
    // appears in the reflog (historical / likely dangling).
    const rec = store.recovered.value;
    expect(rec.map((r) => r.oid)).toEqual(["c1", "a".repeat(40)]);
    expect(rec.find((r) => r.oid === "c1")!.live).toBe(true);
    expect(rec.find((r) => r.oid === "a".repeat(40))!.live).toBe(false);
  });

  it("reports a SHA-256 repository as unsupported without crashing", async () => {
    const { engine } = fakeEngine();
    const sha256Engine: StoreEngine = {
      ...engine,
      async connect(): Promise<ConnectInfo> {
        return { headRef: "refs/heads/main", headOid: "c1", objectFormat: "sha256" };
      },
    };
    const { backend } = fakeBackend(sha256Engine);
    const store = createRepoStore(backend);
    await store.connect("https://host.test/.git/");
    expect(store.connection.value.status).toBe("error");
    expect(store.connection.value.message).toMatch(/SHA-256/);
  });
});
