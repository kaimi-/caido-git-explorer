import type { Result } from "./result";

/**
 * Optional request template reused for every fetch to a connected repository.
 * `headers` are sent only to the repository's own origin (never forwarded
 * across a cross-origin redirect). `fromRequestId` lets the backend derive
 * headers from an existing Caido request.
 */
export type AuthTemplate = {
  headers?: Record<string, string>;
  fromRequestId?: string;
};

/** Result of probing `<base>/.git/HEAD` during the runtime prototype. */
export type HeadProbe = {
  status: number;
  headers: Record<string, string[]>;
  /** base64 of the raw response body; absent when there was no body. */
  b64?: string;
};

/**
 * Result of fetching one `.git`-relative path. Mirrors the frontend's
 * `RpcFetchResult`; the body crosses the RPC boundary as base64.
 */
export type FetchResult = {
  /** base64 body; absent when the path is not available (non-200/206 or empty). */
  b64?: string;
  status: number;
  byteLength: number;
  cacheHit: boolean;
  fromRange: boolean;
};

/** Identity of a connected repository: its id (origin+auth+url) and canonical base. */
export type RepoHandle = {
  repoId: string;
  baseUrl: string;
};

/** Per-repository cache statistics. */
export type CacheStats = {
  count: number;
  bytes: number;
  maxBytes: number;
};

/** Tunable resource limits (shared shape; the backend's `Limits` is this type). */
export type Config = {
  maxResponseBytes: number;
  maxObjectBytes: number;
  inlineThreshold: number;
  maxCacheBytes: number;
  concurrency: number;
  timeoutMs: number;
  retries: number;
};

/** Result of an export-to-data-directory operation. */
export type ExportResult = {
  path: string;
};

export type API = {
  // Runtime-prototype calls (Phase 1 Diagnostics; SDK-independent binary relay).
  echoBytes: (b64: string) => Result<string>;
  probeHead: (
    baseUrl: string,
    auth?: AuthTemplate,
  ) => Promise<Result<HeadProbe>>;

  // Production contract (spec §5/§6). All reads go through a connected repo so
  // the backend can cache, de-duplicate, and isolate by auth context.
  /** Register a repository (origin+auth+url → repoId); no fetching happens here. */
  connectRepo: (
    baseUrl: string,
    auth?: AuthTemplate,
  ) => Promise<Result<RepoHandle>>;
  /** Fetch one `.git`-relative path for a connected repo. Cached & de-duplicated. */
  fetchGitPath: (
    repoId: string,
    path: string,
    range?: [number, number],
  ) => Promise<Result<FetchResult>>;
  /** Drop a repo's registration and cancel its pending fetches. */
  disconnectRepo: (repoId: string) => Promise<Result<void>>;
  /** Cache statistics for a connected repo. */
  cacheStats: (repoId: string) => Promise<Result<CacheStats>>;
  /** Clear one repo's cache, or (no arg) every repo's cache. */
  clearCache: (repoId?: string) => Promise<Result<void>>;
  /** Export decoded entries to the plugin data directory (implemented in Phase 10). */
  exportToDataDir: (
    repoId: string,
    entries: { path: string; b64: string }[],
  ) => Promise<Result<ExportResult>>;
  /** Read the current resource limits. */
  getConfig: () => Promise<Result<Config>>;
  /** Merge a partial config and return the effective limits. */
  setConfig: (partial: Partial<Config>) => Promise<Result<Config>>;
};
