/**
 * Default resource limits for the Git Explorer backend. Plain configuration
 * data (no logic): the transport cap (2.4), the cache's inline/file threshold
 * and byte cap (2.5), and the registry's concurrency/timeout/retry budget (2.6).
 * The frontend may override any of these via the config RPC. The shape is the
 * shared `Config` type so it crosses the RPC boundary unchanged.
 */
import type { Config } from "shared";

export type Limits = Config;

export const DEFAULT_LIMITS: Limits = {
  maxResponseBytes: 50 * 1024 * 1024,
  maxObjectBytes: 100 * 1024 * 1024,
  inlineThreshold: 16 * 1024,
  maxCacheBytes: 256 * 1024 * 1024,
  concurrency: 6,
  timeoutMs: 30_000,
  retries: 2,
};
