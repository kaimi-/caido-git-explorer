/**
 * Default resource limits for the Git Explorer backend. Plain configuration
 * data (no logic): the transport cap (2.4), the cache's inline/file threshold
 * and byte cap (2.5), and the registry's concurrency/timeout/retry budget (2.6).
 * The frontend may override any of these per repository via the config RPC.
 */
export type Limits = {
  /** Reject/abort any single HTTP response larger than this. */
  maxResponseBytes: number;
  /** Reject any inflated git object larger than this (decompression-bomb guard). */
  maxObjectBytes: number;
  /** Cache entries at least this large are spilled to a file, not an inline BLOB. */
  inlineThreshold: number;
  /** Evict (LRU) once the cache's total stored bytes exceed this. */
  maxCacheBytes: number;
  /** Maximum concurrent outbound requests per repository. */
  concurrency: number;
  /** Per-request timeout in milliseconds. */
  timeoutMs: number;
  /** Retry attempts for a transient failure. */
  retries: number;
};

export const DEFAULT_LIMITS: Limits = {
  maxResponseBytes: 50 * 1024 * 1024,
  maxObjectBytes: 100 * 1024 * 1024,
  inlineThreshold: 16 * 1024,
  maxCacheBytes: 256 * 1024 * 1024,
  concurrency: 6,
  timeoutMs: 30_000,
  retries: 2,
};
