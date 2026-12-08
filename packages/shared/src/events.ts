// Events the backend emits to the frontend (network transparency, spec §5).
// Emit from the backend with `sdk.api.send("event:name", payload)`.

/** One entry in the request log: a single `fetchGitPath` resolution. */
export type FetchLog = {
  /** The resolved absolute URL (empty when the call failed before a URL formed). */
  url: string;
  /** HTTP status (0 when no response was obtained). */
  status: number;
  byteLength: number;
  /** True when served from cache (no server request was made). */
  cacheHit: boolean;
  /** True when the response was a 206 partial (Range) response. */
  fromRange: boolean;
  /** Wall-clock duration of the resolution, in milliseconds. */
  durationMs: number;
  /** The `.git`-relative path requested, for semantic enrichment in the UI. */
  path?: string;
  /** A processing error message, when the fetch failed or was rejected. */
  error?: string;
};

/** Progress of a large transfer (e.g. a whole-pack fallback download). */
export type FetchProgress = {
  repoId: string;
  path: string;
  received: number;
  total?: number;
};

export type Events = {
  "fetch:log": (payload: FetchLog) => void;
  "fetch:progress": (payload: FetchProgress) => void;
};
