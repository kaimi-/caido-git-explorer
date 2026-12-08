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
  /** base64 of the raw response body, or null when there was no body. */
  b64: string | null;
};

/**
 * Result of fetching one `.git`-relative path. Mirrors the frontend's
 * `RpcFetchResult`; the body crosses the RPC boundary as base64.
 */
export type FetchResult = {
  b64: string | null;
  status: number;
  byteLength: number;
  cacheHit: boolean;
  fromRange: boolean;
};

export type API = {
  // Template demo call (removed once the Diagnostics panel lands).
  generateRandomString: (length: number) => Result<string>;
  // Runtime-prototype calls (Phase 1).
  echoBytes: (b64: string) => Result<string>;
  probeHead: (baseUrl: string, auth?: AuthTemplate) => Promise<Result<HeadProbe>>;
  /** Fetch one `.git`-relative path (optionally a byte range). Uncached in v1. */
  fetchGitPath: (
    baseUrl: string,
    path: string,
    range?: [number, number],
    auth?: AuthTemplate,
  ) => Promise<Result<FetchResult>>;
};
