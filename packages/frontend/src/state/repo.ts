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
import type { AuthTemplate, Config, FetchLog } from "shared";
import { reactive, type Ref, ref } from "vue";

import {
  type CollectResult,
  collectTreeFiles,
  sanitizeZipPath,
} from "@/components/exportModel";
import {
  type ConfigSection,
  METADATA_FILES,
  parseGitConfig,
} from "@/components/metadataModel";
import { decodeText, isBinary } from "@/git/bytes";
import { computeDiff, type DiffResult } from "@/git/diffModel";
import type {
  CommitInfo,
  ConnectInfo,
  ObjectFormat,
  TreeEntry,
} from "@/git/engine";
import {
  collectRecovered,
  type RecoveredOid,
  type ReflogEntry,
} from "@/git/reflog";
import { createZip, type ZipEntry } from "@/git/zip";

export type Availability =
  "available" | "unavailable" | "cached" | "not-retrieved";
export type NodeSource = "commit" | "index";

/** A reflog entry tagged with the log file it came from. */
export type ReflogRow = ReflogEntry & { source: string };

/** A rendered two-revision diff of one path, or an error while producing it. */
export type DiffState = {
  path: string;
  oidA: string;
  oidB: string;
  result: DiffResult | undefined;
  error: string | undefined;
};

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
  bytes: Uint8Array | undefined;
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
  headRef: string | undefined;
  headOid: string | undefined;
  objectFormat: ObjectFormat;
};

export type RefsState = {
  branches: string[];
  tags: string[];
  head: string | undefined;
};

/** A request-log row: the raw fetch event plus the user action it belonged to. */
export type LogRow = FetchLog & {
  oid?: string;
  objectType?: "blob" | "tree" | "commit";
  logicalPath?: string;
};

type ActionContext = {
  oid: string;
  objectType: "blob" | "tree" | "commit";
  logicalPath: string;
};

const MAX_LOG_ROWS = 1000;
/** Default cap on total uncompressed bytes in a single export (spec §9). */
const MAX_EXPORT_BYTES = 512 * 1024 * 1024;

/** A decoded raw-metadata file for the metadata viewer (spec §7). */
export type MetadataEntry = {
  path: string;
  label: string;
  status: "available" | "unavailable";
  binary: boolean;
  text?: string;
  bytes?: Uint8Array;
  config?: ConfigSection[];
};

/** The subset of the git engine the store depends on (injectable for tests). */
export type StoreEngine = {
  connect(): Promise<ConnectInfo>;
  listRefs(): Promise<RefsState>;
  resolveRef(ref: string): Promise<string>;
  readCommit(oid: string): Promise<{ tree: string }>;
  readTag(oid: string): Promise<{ object: string; type: string }>;
  log(ref: string, depth: number): Promise<CommitInfo[]>;
  fileHistory(
    ref: string,
    filepath: string,
    depth: number,
  ): Promise<CommitInfo[]>;
  readReflog(logPath: string): Promise<ReflogEntry[]>;
  readGitFile(
    path: string,
  ): Promise<{ bytes: Uint8Array | undefined; status: number }>;
  readIndexEntries(): Promise<{ path: string; oid: string; mode: string }[]>;
  readTree(oid: string): Promise<TreeEntry[]>;
  readBlob(oid: string, filepath?: string): Promise<Uint8Array>;
};

/** Connects a repo (obtaining its repoId + engine) and clears its cache. */
export type RepoBackend = {
  connect(
    baseUrl: string,
    auth?: AuthTemplate,
  ): Promise<{ repoId: string; engine: StoreEngine }>;
  clearCache(repoId: string): Promise<void>;
};

const joinPath = (parent: string, name: string): string =>
  parent ? `${parent}/${name}` : name;

function makeNode(
  parent: string,
  entry: TreeEntry,
  source: NodeSource,
): TreeNode {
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

/** A built export archive and what went into it. */
export type ExportZipResult = {
  zip: Uint8Array;
  included: number;
  skipped: string[];
  truncated: boolean;
};

/** The store's public surface: reactive state plus the actions that change it. */
export type RepoStore = {
  connection: Ref<ConnectionState>;
  repo: Ref<RepoState | undefined>;
  refs: Ref<RefsState>;
  currentRef: Ref<string | undefined>;
  tree: Map<string, TreeNode>;
  openFile: Ref<OpenFile | undefined>;
  requestLog: Ref<LogRow[]>;
  config: Ref<Config | undefined>;
  history: Ref<CommitInfo[]>;
  historyDone: Ref<boolean>;
  metadata: Ref<MetadataEntry[]>;
  reconstructedFromIndex: Ref<boolean>;
  fileHistory: Ref<CommitInfo[]>;
  fileHistoryPath: Ref<string | undefined>;
  diff: Ref<DiffState | undefined>;
  authTemplate: Ref<AuthTemplate | undefined>;
  reflog: Ref<ReflogRow[]>;
  recovered: Ref<RecoveredOid[]>;
  metadataLoading: Ref<boolean>;
  historyLoading: Ref<boolean>;
  reflogLoading: Ref<boolean>;
  connect: (baseUrl: string, auth?: AuthTemplate) => Promise<void>;
  disconnect: () => void;
  selectRef: (ref: string) => Promise<void>;
  expandDir: (path: string) => Promise<void>;
  openPath: (path: string) => Promise<void>;
  refresh: () => Promise<void>;
  clearCache: () => Promise<void>;
  /** Clear the request log (UI action; no network). */
  clearRequestLog: () => void;
  logFetch: (entry: FetchLog) => void;
  loadHistory: () => Promise<void>;
  loadMoreHistory: () => Promise<void>;
  loadReflog: () => Promise<void>;
  loadFileHistory: (path: string) => Promise<void>;
  clearFileHistory: () => void;
  showDiff: (path: string, oidA: string, oidB: string) => Promise<void>;
  clearDiff: () => void;
  loadMetadata: () => Promise<void>;
  collectExportFiles: (maxFiles?: number) => Promise<CollectResult>;
  buildExportZip: (
    files: { path: string; oid: string }[],
    opts?: { maxBytes?: number },
  ) => Promise<ExportZipResult>;
};

export function createRepoStore(backend: RepoBackend): RepoStore {
  const connection = ref<ConnectionState>({ status: "disconnected" });
  const repo = ref<RepoState>();
  const refs = ref<RefsState>({ branches: [], tags: [], head: undefined });
  const currentRef = ref<string>();
  const tree = reactive(new Map<string, TreeNode>());
  const openFile = ref<OpenFile>();
  const requestLog = ref<LogRow[]>([]);
  const config = ref<Config>();
  const history = ref<CommitInfo[]>([]);
  const historyDone = ref(false);
  const metadata = ref<MetadataEntry[]>([]);
  /** True when the tree was reconstructed from `.git/index` (no commit). */
  const reconstructedFromIndex = ref(false);
  /** Per-file revision history (the commits that touched `fileHistoryPath`). */
  const fileHistory = ref<CommitInfo[]>([]);
  const fileHistoryPath = ref<string>();
  /** The current two-revision diff, if any. */
  const diff = ref<DiffState>();
  /** The auth template in use, exposed so integrations can reuse credentials. */
  const authTemplate = ref<AuthTemplate | undefined>(undefined);
  /** Reflog entries (newest-first) and the distinct commits they recover. */
  const reflog = ref<ReflogRow[]>([]);
  const recovered = ref<RecoveredOid[]>([]);
  /** In-flight flags, so views show "loading" rather than a premature empty
   * state (and don't double-load) while a lazy fetch is still running. */
  const metadataLoading = ref(false);
  const historyLoading = ref(false);
  const reflogLoading = ref(false);

  const HISTORY_PAGE = 50;
  const FILE_HISTORY_DEPTH = 50;
  let historyDepth = 0;

  let engine: StoreEngine | undefined;
  let repoId: string | undefined;
  let rootTreeOid: string | undefined;
  let lastBaseUrl: string | undefined;
  let lastAuth: AuthTemplate | undefined;
  // The user action in progress, used to enrich raw fetch:log events with the
  // logical path / oid / object type the read was for.
  let activeContext: ActionContext | undefined;

  /** Append a backend `fetch:log` event to the request log (with any context). */
  function logFetch(entry: FetchLog): void {
    const row: LogRow = { ...entry, ...(activeContext ?? {}) };
    const next =
      requestLog.value.length >= MAX_LOG_ROWS
        ? requestLog.value.slice(1)
        : requestLog.value.slice();
    next.push(row);
    requestLog.value = next;
  }

  /** Resolve a ref to its root tree and populate the top-level nodes only. */
  async function loadRoot(
    e: StoreEngine,
    info: ConnectInfo,
    ref: string,
  ): Promise<void> {
    tree.clear();
    reconstructedFromIndex.value = false;
    try {
      const headOid = info.headOid ?? (await e.resolveRef(ref));
      const commit = await e.readCommit(headOid);
      rootTreeOid = commit.tree;
      const entries = await e.readTree(commit.tree);
      for (const entry of entries) {
        const node = makeNode("", entry, "commit");
        tree.set(node.path, node);
      }
    } catch (commitErr) {
      // No resolvable HEAD commit/tree (e.g. commits deleted). Reconstruct the
      // working tree from `.git/index` so the repo is still browseable.
      let idx: { path: string; oid: string; mode: string }[] = [];
      try {
        idx = await e.readIndexEntries();
      } catch {
        throw commitErr; // no commit and no index — surface the original failure
      }
      if (idx.length === 0) throw commitErr;
      buildIndexTree(idx);
      rootTreeOid = undefined;
      reconstructedFromIndex.value = true;
    }
  }

  /** Populate the tree Map from flat index paths, tagging nodes source=index.
   * The whole directory structure comes from the single index read; blobs are
   * still fetched lazily when a file is opened. */
  function buildIndexTree(entries: { path: string; oid: string }[]): void {
    const seenDirs = new Set<string>();
    for (const { path, oid } of entries) {
      const parts = path.split("/");
      let prefix = "";
      for (let i = 0; i < parts.length - 1; i++) {
        const name = parts[i]!;
        const dirPath = prefix ? `${prefix}/${name}` : name;
        if (!seenDirs.has(dirPath)) {
          seenDirs.add(dirPath);
          tree.set(dirPath, {
            name,
            path: dirPath,
            type: "tree",
            oid: "",
            childrenLoaded: true,
            availability: "available",
            source: "index",
          });
        }
        prefix = dirPath;
      }
      const name = parts[parts.length - 1]!;
      tree.set(path, {
        name,
        path,
        type: "blob",
        oid,
        childrenLoaded: false,
        availability: "not-retrieved",
        source: "index",
      });
    }
  }

  async function connect(baseUrl: string, auth?: AuthTemplate): Promise<void> {
    connection.value = { status: "connecting" };
    lastBaseUrl = baseUrl;
    lastAuth = auth;
    authTemplate.value = auth;
    activeContext = undefined;
    history.value = [];
    historyDone.value = false;
    historyDepth = 0;
    metadata.value = [];
    reconstructedFromIndex.value = false;
    try {
      const connected = await backend.connect(baseUrl, auth);
      engine = connected.engine;
      repoId = connected.repoId;
      const info = await engine.connect();
      refs.value = await engine.listRefs();
      const ref =
        info.headRef ?? refs.value.head ?? refs.value.branches[0] ?? "HEAD";
      currentRef.value = ref;
      repo.value = {
        repoId,
        baseUrl,
        headRef: info.headRef,
        headOid: info.headOid,
        objectFormat: info.objectFormat,
      };
      if (info.objectFormat === "sha256") {
        // SHA-256 objects can't be read by the SHA-1 engine (v1 scope). Surface
        // a clear status instead of letting a tree read fail obscurely.
        connection.value = {
          status: "error",
          message: "SHA-256 repositories are not supported in v1",
        };
        return;
      }
      await loadRoot(engine, info, ref);
      connection.value = { status: "connected" };
    } catch (e) {
      connection.value = {
        status: "error",
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }

  function disconnect(): void {
    engine = undefined;
    repoId = undefined;
    rootTreeOid = undefined;
    repo.value = undefined;
    refs.value = { branches: [], tags: [], head: undefined };
    currentRef.value = undefined;
    tree.clear();
    openFile.value = undefined;
    history.value = [];
    historyDone.value = false;
    historyDepth = 0;
    metadata.value = [];
    reconstructedFromIndex.value = false;
    fileHistory.value = [];
    fileHistoryPath.value = undefined;
    diff.value = undefined;
    authTemplate.value = undefined;
    reflog.value = [];
    recovered.value = [];
    metadataLoading.value = false;
    historyLoading.value = false;
    reflogLoading.value = false;
    connection.value = { status: "disconnected" };
  }

  async function expandDir(path: string): Promise<void> {
    const node = tree.get(path);
    if (!engine || !node || node.type !== "tree" || node.childrenLoaded) return;
    activeContext = {
      oid: node.oid,
      objectType: "tree",
      logicalPath: node.path,
    };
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
    activeContext = {
      oid: node.oid,
      objectType: node.type,
      logicalPath: node.path,
    };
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
        bytes: undefined,
        size: 0,
        status: "unavailable",
        source: node.source,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }

  /** Resolve a ref/oid to its commit tree, peeling an annotated tag if needed. */
  async function treeOfRef(e: StoreEngine, ref: string): Promise<string> {
    const oid = await e.resolveRef(ref);
    try {
      return (await e.readCommit(oid)).tree;
    } catch (commitErr) {
      // Annotated tag: peel to the commit it points at (possibly via a chain).
      try {
        let target = oid;
        for (let i = 0; i < 10; i++) {
          const tag = await e.readTag(target);
          target = tag.object;
          if (tag.type === "commit") return (await e.readCommit(target)).tree;
        }
      } catch {
        /* not a tag — fall through */
      }
      throw commitErr;
    }
  }

  async function selectRef(ref: string): Promise<void> {
    if (!engine) return;
    currentRef.value = ref;
    openFile.value = undefined;
    activeContext = undefined;
    history.value = [];
    historyDone.value = false;
    historyDepth = 0;
    fileHistory.value = [];
    fileHistoryPath.value = undefined;
    diff.value = undefined;
    try {
      const treeOid = await treeOfRef(engine, ref);
      rootTreeOid = treeOid;
      tree.clear();
      const entries = await engine.readTree(treeOid);
      for (const entry of entries) {
        const node = makeNode("", entry, "commit");
        tree.set(node.path, node);
      }
    } catch (e) {
      connection.value = {
        status: "error",
        message: e instanceof Error ? e.message : String(e),
      };
    }
  }

  async function refresh(): Promise<void> {
    if (lastBaseUrl !== undefined) await connect(lastBaseUrl, lastAuth);
  }

  /** Load the first page of commit history for the current ref (lazy). */
  async function loadHistory(): Promise<void> {
    const refName = currentRef.value;
    if (!engine || refName === undefined || historyLoading.value) return;
    historyDepth = HISTORY_PAGE;
    activeContext = undefined;
    historyLoading.value = true;
    try {
      const commits = await engine.log(refName, historyDepth);
      history.value = commits;
      historyDone.value = commits.length < historyDepth;
    } finally {
      historyLoading.value = false;
    }
  }

  /** Extend the history by another page (re-walks from the ref, cached). */
  async function loadMoreHistory(): Promise<void> {
    const refName = currentRef.value;
    if (!engine || refName === undefined || historyDone.value) return;
    historyDepth += HISTORY_PAGE;
    activeContext = undefined;
    const commits = await engine.log(refName, historyDepth);
    history.value = commits;
    historyDone.value = commits.length < historyDepth;
  }

  /**
   * Mine the reflog(s) to recover commits the ancestry walk can't reach.
   * Reads `logs/HEAD` plus each known branch's log, labels every distinct
   * commit oid live (a current ref/HEAD tip) or historical (reflog-only — a
   * likely-dangling recovery candidate). Lazy: run only on demand, and it
   * never computes full-graph reachability.
   */
  async function loadReflog(): Promise<void> {
    if (!engine || reflogLoading.value) return;
    const e = engine;
    activeContext = undefined;
    reflogLoading.value = true;
    try {
      const paths = [
        "logs/HEAD",
        ...refs.value.branches.map((b) => `logs/refs/heads/${b}`),
      ];
      const all: ReflogRow[] = [];
      for (const p of paths) {
        try {
          for (const entry of await e.readReflog(p))
            all.push({ ...entry, source: p });
        } catch {
          /* a missing/unreadable log is skipped — partial repos stay useful */
        }
      }
      // Live tips: the current HEAD oid plus every resolvable branch/tag tip.
      const tips = new Set<string>();
      const headOid = repo.value?.headOid;
      if (headOid !== undefined) tips.add(headOid);
      const refNames = [
        ...refs.value.branches.map((b) => `refs/heads/${b}`),
        ...refs.value.tags.map((t) => `refs/tags/${t}`),
      ];
      for (const name of refNames) {
        try {
          tips.add(await e.resolveRef(name));
        } catch {
          /* unresolvable ref — skip */
        }
      }
      const ascending = [...all].sort((a, b) => a.timestamp - b.timestamp);
      recovered.value = collectRecovered(ascending, tips);
      reflog.value = [...all].sort((a, b) => b.timestamp - a.timestamp); // newest-first
    } finally {
      reflogLoading.value = false;
    }
  }

  /** Load the revision history for one path (the commits that touched it). */
  async function loadFileHistory(path: string): Promise<void> {
    const refName = currentRef.value;
    if (!engine || refName === undefined) return;
    activeContext = undefined;
    fileHistoryPath.value = path;
    diff.value = undefined;
    try {
      fileHistory.value = await engine.fileHistory(
        refName,
        path,
        FILE_HISTORY_DEPTH,
      );
    } catch {
      fileHistory.value = [];
    }
  }

  function clearFileHistory(): void {
    fileHistoryPath.value = undefined;
    fileHistory.value = [];
    diff.value = undefined;
  }

  /** Diff a path between two commits, fetching exactly those two blobs. */
  async function showDiff(
    path: string,
    oidA: string,
    oidB: string,
  ): Promise<void> {
    if (!engine) return;
    diff.value = { path, oidA, oidB, result: undefined, error: undefined };
    try {
      activeContext = { oid: oidA, objectType: "blob", logicalPath: path };
      const a = await engine.readBlob(oidA, path);
      activeContext = { oid: oidB, objectType: "blob", logicalPath: path };
      const b = await engine.readBlob(oidB, path);
      diff.value = {
        path,
        oidA,
        oidB,
        result: computeDiff(a, b),
        error: undefined,
      };
    } catch (e) {
      diff.value = {
        path,
        oidA,
        oidB,
        result: undefined,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }

  function clearDiff(): void {
    diff.value = undefined;
  }

  /** Fetch and decode the raw git metadata files (spec §7). */
  async function loadMetadata(): Promise<void> {
    if (!engine || metadataLoading.value) return;
    const e = engine;
    activeContext = undefined;
    metadataLoading.value = true;
    try {
      // Fetch the metadata files concurrently (order preserved) so the view
      // fills in roughly one round-trip instead of ~seven sequential ones.
      const out = await Promise.all(
        METADATA_FILES.map(async (def): Promise<MetadataEntry> => {
          const r = await e.readGitFile(def.path);
          if (!r.bytes) {
            return {
              path: def.path,
              label: def.label,
              status: "unavailable",
              binary: false,
            };
          }
          const binary = def.binary ?? isBinary(r.bytes);
          const text = binary ? undefined : decodeText(r.bytes);
          const configSections =
            def.path === ".git/config" && text !== undefined
              ? parseGitConfig(text)
              : undefined;
          return {
            path: def.path,
            label: def.label,
            status: "available",
            binary,
            text,
            bytes: r.bytes,
            config: configSections,
          };
        }),
      );
      metadata.value = out;
    } finally {
      metadataLoading.value = false;
    }
  }

  /** Walk the whole current-revision tree, listing every blob (no blob fetch). */
  async function collectExportFiles(maxFiles?: number): Promise<CollectResult> {
    if (!engine || rootTreeOid === undefined)
      return { files: [], truncated: false };
    return collectTreeFiles(
      engine,
      rootTreeOid,
      maxFiles !== undefined && maxFiles > 0 ? { maxFiles } : {},
    );
  }

  /** Fetch the given files and build a ZIP; unavailable objects are skipped. */
  async function buildExportZip(
    files: { path: string; oid: string }[],
    opts: { maxBytes?: number } = {},
  ): Promise<ExportZipResult> {
    if (!engine)
      return {
        zip: await createZip([]),
        included: 0,
        skipped: [],
        truncated: false,
      };
    const maxBytes = opts.maxBytes ?? MAX_EXPORT_BYTES;
    const entries: ZipEntry[] = [];
    const skipped: string[] = [];
    let total = 0;
    let truncated = false;
    for (const f of files) {
      try {
        const bytes = await engine.readBlob(f.oid);
        // Bound total uncompressed output (spec §9: resource exhaustion); stop
        // cleanly and flag truncation rather than exhausting memory.
        if (total + bytes.length > maxBytes) {
          truncated = true;
          break;
        }
        total += bytes.length;
        entries.push({ path: sanitizeZipPath(f.path), bytes });
      } catch {
        skipped.push(f.path);
      }
    }
    const zip = await createZip(entries);
    return { zip, included: entries.length, skipped, truncated };
  }

  async function clearCache(): Promise<void> {
    if (repoId !== undefined) await backend.clearCache(repoId);
  }

  function clearRequestLog(): void {
    requestLog.value = [];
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
    history,
    historyDone,
    metadata,
    reconstructedFromIndex,
    fileHistory,
    fileHistoryPath,
    diff,
    authTemplate,
    reflog,
    recovered,
    metadataLoading,
    historyLoading,
    reflogLoading,
    // actions
    connect,
    disconnect,
    selectRef,
    expandDir,
    openPath,
    refresh,
    clearCache,
    clearRequestLog,
    logFetch,
    loadHistory,
    loadMoreHistory,
    loadReflog,
    loadFileHistory,
    clearFileHistory,
    showDiff,
    clearDiff,
    loadMetadata,
    collectExportFiles,
    buildExportZip,
  };
}
