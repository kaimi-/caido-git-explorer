/**
 * Repository registry: the backend's per-repo coordinator over the transport
 * and cache. It assigns each connected repository a `repoId` that folds in both
 * the base URL and the auth context (`hashAuth`), so two targets — or the same
 * target with different credentials — never share cached bytes (cache
 * isolation). On top of the transport it adds:
 *
 *   - read-through caching (cache hit → no server request),
 *   - in-flight de-duplication (concurrent identical reads share one request),
 *   - a concurrency semaphore bounding parallel sends per registry,
 *   - cancellation: `disconnect` rejects every pending fetch for the repo.
 */
import type { AuthTemplate, CacheStats } from "shared";

import { type AuthContext, hashAuth, normalizeAuth } from "./auth";
import type { Cache } from "./cache";
import {
  type FetchOptions,
  type FetchOutcome,
  resolveUrl,
  type Transport,
} from "./transport";

export type RegistryCfg = { concurrency: number };

export type RepoHandle = { repoId: string; baseUrl: string };

export type RegistryFetchResult = FetchOutcome & {
  cacheHit: boolean;
  url: string;
};

/** The registry's interface (see the module comment). */
export type Registry = {
  connect: (baseUrl: string, auth?: AuthTemplate) => Promise<RepoHandle>;
  fetchGitPath: (
    repoId: string,
    path: string,
    opts?: FetchOptions,
  ) => Promise<RegistryFetchResult>;
  disconnect: (repoId: string) => void;
  stats: (repoId: string) => Promise<CacheStats>;
  clear: (repoId?: string) => Promise<void>;
};

/** Canonical form of a base URL for identity: trimmed, no trailing slash or `.git`. */
function normalizeUrl(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/\.git$/i, "");
}

/** A rejectable token shared by all in-flight fetches of one connected repo. */
type AbortToken = {
  signal: Promise<never>;
  abort: (e: Error) => void;
  aborted: boolean;
};

function createAbortToken(): AbortToken {
  let rejectFn: (e: Error) => void = () => {};
  const token: AbortToken = {
    aborted: false,
    abort: (e) => {
      token.aborted = true;
      rejectFn(e);
    },
    signal: new Promise<never>((_, reject) => {
      rejectFn = reject;
    }),
  };
  // Prevent an "unhandled rejection" if the token aborts with no live race left.
  token.signal.catch(() => {});
  return token;
}

/** Counting semaphore: at most `max` holders at once; the rest queue FIFO. */
function createSemaphore(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const acquire = (): Promise<void> =>
    new Promise((resolve) => {
      if (active < max) {
        active++;
        resolve();
      } else {
        queue.push(() => {
          active++;
          resolve();
        });
      }
    });
  const release = (): void => {
    active--;
    const next = queue.shift();
    if (next) next(); // hands the freed slot straight to the next waiter
  };
  return { acquire, release };
}

export function createRegistry(
  transport: Transport,
  cache: Cache,
  cfg: RegistryCfg,
): Registry {
  type Entry = { baseUrl: string; auth: AuthContext; token: AbortToken };
  const repos = new Map<string, Entry>();
  const inflight = new Map<string, Promise<RegistryFetchResult>>();
  const sem = createSemaphore(cfg.concurrency);

  function connect(baseUrl: string, auth?: AuthTemplate): Promise<RepoHandle> {
    const authCtx = normalizeAuth(auth, baseUrl);
    const canonical = normalizeUrl(baseUrl);
    const repoId = `${hashAuth(authCtx)}@${canonical}`;
    repos.set(repoId, {
      baseUrl: canonical,
      auth: authCtx,
      token: createAbortToken(),
    });
    return Promise.resolve({ repoId, baseUrl: canonical });
  }

  function cacheKeyFor(path: string, opts: FetchOptions): string {
    return opts.range ? `${path}#${opts.range[0]}-${opts.range[1]}` : path;
  }

  async function fetchGitPath(
    repoId: string,
    path: string,
    opts: FetchOptions = {},
  ): Promise<RegistryFetchResult> {
    const entry = repos.get(repoId);
    if (!entry) throw new Error(`unknown repo: ${repoId}`);
    const { token } = entry;
    const cacheKey = cacheKeyFor(path, opts);
    const dedupKey = `${repoId}\u0000${cacheKey}`;

    const existing = inflight.get(dedupKey);
    if (existing) return existing;

    const url = resolveUrl(entry.baseUrl, path);
    const inner = async (): Promise<RegistryFetchResult> => {
      const cached = await cache.get(repoId, cacheKey);
      if (cached) {
        return {
          bytes: cached,
          status: 200,
          headers: {},
          byteLength: cached.length,
          fromRange: Boolean(opts.range),
          cacheHit: true,
          url,
        };
      }
      await sem.acquire();
      try {
        const res = await transport.fetchPath(entry.baseUrl, path, {
          ...opts,
          auth: entry.auth,
        });
        if (res.bytes && !token.aborted) {
          await cache.put(repoId, cacheKey, res.bytes, "raw");
        }
        return { ...res, cacheHit: false, url };
      } finally {
        sem.release();
      }
    };

    // Race the whole operation against the repo's abort token so `disconnect`
    // rejects it immediately, even before it reaches its first await.
    const promise = Promise.race([
      inner(),
      token.signal,
    ]) as Promise<RegistryFetchResult>;
    inflight.set(dedupKey, promise);
    const cleanup = (): void => {
      inflight.delete(dedupKey);
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  function disconnect(repoId: string): void {
    const entry = repos.get(repoId);
    if (entry)
      entry.token.abort(new Error("cancelled: repository disconnected"));
    repos.delete(repoId);
    for (const key of [...inflight.keys()]) {
      if (key.startsWith(`${repoId}\u0000`)) inflight.delete(key);
    }
  }

  function stats(repoId: string): Promise<CacheStats> {
    return cache.stats(repoId);
  }

  function clear(repoId?: string): Promise<void> {
    return cache.clear(repoId);
  }

  return { connect, fetchGitPath, disconnect, stats, clear };
}
