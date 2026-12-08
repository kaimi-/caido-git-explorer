/**
 * The `GitFetcher` seam. The git engine (virtual FS, pack reader) depends only
 * on this function type, never on Caido. In the plugin it wraps the backend
 * RPC (`fetchGitPath`, which returns base64); in tests it wraps the fixture
 * server directly. This is what makes the whole engine testable headless.
 */
import { b64ToBytes } from "./bytes";

export type GitFetchResult = {
  /** Decoded response body; undefined when the path was not found / not an object. */
  bytes: Uint8Array | undefined;
  status: number;
  byteLength: number;
  cacheHit: boolean;
  /** True when the response was a 206 partial (Range) response. */
  fromRange: boolean;
};

export type GitFetcher = (
  path: string,
  range?: [number, number],
) => Promise<GitFetchResult>;

/** Shape returned by the backend `fetchGitPath` RPC (base64-encoded body). */
export type RpcFetchResult = {
  /** Absent when the path is not available (JSON drops undefined over RPC). */
  b64?: string;
  status: number;
  byteLength: number;
  cacheHit: boolean;
  fromRange: boolean;
};

/** Adapt a base64-returning RPC call into a bytes-returning `GitFetcher`. */
export function rpcFetcher(
  call: (path: string, range?: [number, number]) => Promise<RpcFetchResult>,
): GitFetcher {
  return async (path, range) => {
    const r = await call(path, range);
    return {
      // Checked by type, not against undefined: this crosses the RPC boundary.
      bytes: typeof r.b64 === "string" ? b64ToBytes(r.b64) : undefined,
      status: r.status,
      byteLength: r.byteLength,
      cacheHit: r.cacheHit,
      fromRange: r.fromRange,
    };
  };
}
