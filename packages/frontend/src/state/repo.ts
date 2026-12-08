/**
 * Repository state store (composable). Holds the connection, resolved refs, the
 * lazily-built working-tree, the open file, the request log, and config; its
 * actions are the only things that touch the network.
 *
 * Lazy by construction: `connect` fetches HEAD → the root commit → the root
 * tree and nothing deeper; `expandDir` fetches exactly one subtree (and never
 * refetches a directory already loaded); `openPath` fetches exactly one blob.
 * No action performs a speculative fetch. A failing object marks its node
 * `unavailable` and never throws, so a partial repository stays browsable.
 */
import { reactive, ref } from "vue";

import type { AuthTemplate, Config, FetchLog } from "shared";

import type { ConnectInfo, ObjectFormat, TreeEntry } from "@/git/engine";

export type Availability = "available" | "unavailable" | "cached" | "not-retrieved";
export type NodeSource = "commit" | "index";

export type TreeNode = {
  name: string;
  path: string;
  type: "blob" | "tree" | "commit";
  oid: string;
  childrenLoaded: boolean;
  availability: Availability;
  source: NodeSource;
};

export type OpenFile = {
  path: string;
  oid: string;
  bytes: Uint8Array | null;
  size: number;
  status: Availability;
  source: NodeSource;
  error?: string;
};

export type ConnectionState = {
  status: "disconnected" | "connecting" | "connected" | "error";
  message?: string;
};

export type RepoState = {
  repoId: string;
  baseUrl: string;
  headRef: string | null;
  headOid: string | null;
  objectFormat: ObjectFormat;
};

export type RefsState = { branches: string[]; tags: string[]; head: string | null };

/** A request-log row: the raw fetch event plus the user action it belonged to. */
export type LogRow = FetchLog & {
  oid?: string;
  objectType?: "blob" | "tree" | "commit";
  logicalPath?: string;
};

type ActionContext = { oid: string; objectType: "blob" | "tree" | "commit"; logicalPath: string };

const MAX_LOG_ROWS = 1000;

/** The subset of the git engine the store depends on (injectable for tests). */
export type StoreEngine = {
  connect(): Promise<ConnectInfo>;
  listRefs(): Promise<RefsState>;
  resolveRef(ref: string): Promise<string>;
  readCommit(oid: string): Promise<{ tree: string }>;
  readTree(oid: string): Promise<TreeEntry[]>;
  readBlob(oid: string): Promise<Uint8Array>;
};

/** Connects a repo (obtaining its repoId + engine) and clears its cache. */
export type RepoBackend = {
  connect(baseUrl: string, auth?: AuthTemplate): Promise<{ repoId: string; engine: StoreEngine }>;
  clearCache(repoId: string): Promise<void>;
};

const joinPath = (parent: string, name: string): string =>
  parent ? `${parent}/${name}` : name;

function makeNode(parent: string, entry: TreeEntry, source: NodeSource): TreeNode {
  return {
    name: entry.path,
    path: joinPath(parent, entry.path),
    type: entry.type,
    oid: entry.oid,
    childrenLoaded: false,
    availability: "not-retrieved",
    source,
  };
}

export function createRepoStore(backend: RepoBackend) {
  const connection = ref<ConnectionState>({ status: "disconnected" });
  const repo = ref<RepoState | null>(null);
  const refs = ref<RefsState>({ branches: [], tags: [], head: null });
  const currentRef = ref<string | null>(null);
  const tree = reactive(new Map<string, TreeNode>());
  const openFile = ref<OpenFile | null>(null);
  const requestLog = ref<LogRow[]>([]);
  const config = ref<Config | null>(null);

  let engine: StoreEngine | null = null;
  let repoId: string | null = null;
  let lastBaseUrl: string | null = null;
  let lastAuth: AuthTemplate | undefined;
  // The user action in progress, used to enrich raw fetch:log events with the
  // logical path / oid / object type the read was for.
  let activeContext: ActionContext | null = null;

  /** Append a backend `fetch:log` event to the request log (with any context). */
  function logFetch(entry: FetchLog): void {
    const row: LogRow = { ...entry, ...(activeContext ?? {}) };
    const next = requestLog.value.length >= MAX_LOG_ROWS ? requestLog.value.slice(1) : requestLog.value.slice();
    next.push(row);
    requestLog.value = next;
  }

  /** Resolve a ref to its root tree and populate the top-level nodes only. */
  async function loadRoot(e: StoreEngine, info: ConnectInfo, ref: string): Promise<void> {
    tree.clear();
    const headOid = info.headOid ?? (await e.resolveRef(ref));
    const commit = await e.readCommit(headOid);
    const entries = await e.readTree(commit.tree);
    for (const entry of entries) {
      const node = makeNode("", entry, "commit");
      tree.set(node.path, node);
    }
  }

  async function connect(baseUrl: string, auth?: AuthTemplate): Promise<void> {
    connection.value = { status: "connecting" };
    lastBaseUrl = baseUrl;
    lastAuth = auth;
    activeContext = null;
    try {
      const connected = await backend.connect(baseUrl, auth);
      engine = connected.engine;
      repoId = connected.repoId;
      const info = await engine.connect();
      refs.value = await engine.listRefs();
      const ref = info.headRef ?? refs.value.head ?? refs.value.branches[0] ?? "HEAD";
      currentRef.value = ref;
      repo.value = {
        repoId,
        baseUrl,
        headRef: info.headRef,
        headOid: info.headOid,
        objectFormat: info.objectFormat,
      };
      await loadRoot(engine, info, ref);
      connection.value =
        info.objectFormat === "sha256"
          ? { status: "connected", message: "SHA-256 repositories are not supported in v1" }
          : { status: "connected" };
    } catch (e) {
      connection.value = { status: "error", message: e instanceof Error ? e.message : String(e) };
    }
  }

  function disconnect(): void {
    engine = null;
    repoId = null;
    repo.value = null;
    refs.value = { branches: [], tags: [], head: null };
    currentRef.value = null;
    tree.clear();
    openFile.value = null;
    connection.value = { status: "disconnected" };
  }

  async function expandDir(path: string): Promise<void> {
    const node = tree.get(path);
    if (!engine || !node || node.type !== "tree" || node.childrenLoaded) return;
    activeContext = { oid: node.oid, objectType: "tree", logicalPath: node.path };
    try {
      const entries = await engine.readTree(node.oid);
      for (const entry of entries) {
        const child = makeNode(node.path, entry, node.source);
        tree.set(child.path, child);
      }
      node.childrenLoaded = true;
      node.availability = "available";
    } catch {
      node.availability = "unavailable";
    }
  }

  async function openPath(path: string): Promise<void> {
    const node = tree.get(path);
    if (!engine || !node) return;
    activeContext = { oid: node.oid, objectType: node.type, logicalPath: node.path };
    try {
      const bytes = await engine.readBlob(node.oid);
      node.availability = "available";
      openFile.value = {
        path: node.path,
        oid: node.oid,
        bytes,
        size: bytes.length,
        status: "available",
        source: node.source,
      };
    } catch (e) {
      node.availability = "unavailable";
      openFile.value = {
        path: node.path,
        oid: node.oid,
        bytes: null,
        size: 0,
        status: "unavailable",
        source: node.source,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }

  async function selectRef(ref: string): Promise<void> {
    if (!engine) return;
    currentRef.value = ref;
    openFile.value = null;
    activeContext = null;
    try {
      const oid = await engine.resolveRef(ref);
      const commit = await engine.readCommit(oid);
      tree.clear();
      const entries = await engine.readTree(commit.tree);
      for (const entry of entries) {
        const node = makeNode("", entry, "commit");
        tree.set(node.path, node);
      }
    } catch (e) {
      connection.value = { status: "error", message: e instanceof Error ? e.message : String(e) };
    }
  }

  async function refresh(): Promise<void> {
    if (lastBaseUrl) await connect(lastBaseUrl, lastAuth);
  }

  async function clearCache(): Promise<void> {
    if (repoId) await backend.clearCache(repoId);
  }

  return {
    // state
    connection,
    repo,
    refs,
    currentRef,
    tree,
    openFile,
    requestLog,
    config,
    // actions
    connect,
    disconnect,
    selectRef,
    expandDir,
    openPath,
    refresh,
    clearCache,
    logFetch,
  };
}

export type RepoStore = ReturnType<typeof createRepoStore>;
