import type { SDK } from "caido:plugin";
import type {
  API,
  AuthTemplate,
  CacheStats,
  Config,
  ExportResult,
  FetchLog,
  FetchProgress,
  FetchResult,
  HeadProbe,
  RepoHandle,
  Result,
} from "shared";
import { err, ok } from "shared";

import type { Registry } from "./repos";
import { resolveUrl, sendRaw } from "./transport";
import { b64ToBytes, bytesToB64 } from "./util/bytes";
import type { Limits } from "./util/limits";

/** Emit a backend event to the frontend (network-transparency log, spec §5). */
export type Emit = {
  (event: "fetch:log", payload: FetchLog): void;
  (event: "fetch:progress", payload: FetchProgress): void;
};

const msg = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/**
 * Decode a base64 payload and re-encode it, proving binary bytes survive the
 * JSON RPC boundary intact. Used by the Diagnostics panel; it does not touch
 * the SDK.
 */
export function echoBytes(_sdk: SDK, b64: string): Result<string> {
  return ok(bytesToB64(b64ToBytes(b64)));
}

/**
 * Fetch `<base>/.git/HEAD` directly (uncached) and return status, headers, and
 * base64 body. Diagnostics-only; production reads go through the registry.
 */
export async function probeHead(
  sdk: SDK,
  baseUrl: string,
  auth?: AuthTemplate,
): Promise<Result<HeadProbe>> {
  try {
    const res = await sendRaw(sdk, resolveUrl(baseUrl, ".git/HEAD"), auth);
    return ok({
      status: res.status,
      headers: res.headers,
      b64: res.bytes.length > 0 ? bytesToB64(res.bytes) : undefined,
    });
  } catch (e) {
    return err(msg(e));
  }
}

/**
 * The production RPC surface (spec §5/§6), built over a repo registry. Every
 * read goes through `connectRepo` first so the backend can cache, de-duplicate,
 * and isolate by auth context. One `fetch:log` event is emitted per resolution
 * (cache hit or server send) so the UI's request log shows all network activity.
 *
 * `limits` is the live config object shared with the transport and cache: a
 * `setConfig` that mutates it changes the caps those layers read at call time.
 * (Registry concurrency is fixed when the registry is built.)
 */
export function createBackend(deps: {
  registry: Registry;
  emit: Emit;
  limits: Limits;
}): Backend {
  const { registry, emit, limits } = deps;

  async function connectRepo(
    baseUrl: string,
    auth?: AuthTemplate,
  ): Promise<Result<RepoHandle>> {
    try {
      return ok(await registry.connect(baseUrl, auth));
    } catch (e) {
      return err(msg(e));
    }
  }

  async function fetchGitPath(
    repoId: string,
    path: string,
    range?: [number, number],
  ): Promise<Result<FetchResult>> {
    const started = Date.now();
    try {
      const res = await registry.fetchGitPath(
        repoId,
        path,
        range ? { range } : {},
      );
      emit("fetch:log", {
        url: res.url,
        status: res.status,
        byteLength: res.byteLength,
        cacheHit: res.cacheHit,
        fromRange: res.fromRange,
        durationMs: Date.now() - started,
        path,
        error: res.error,
      });
      return ok({
        b64: res.bytes ? bytesToB64(res.bytes) : undefined,
        status: res.status,
        byteLength: res.byteLength,
        cacheHit: res.cacheHit,
        fromRange: res.fromRange,
      });
    } catch (e) {
      emit("fetch:log", {
        url: "",
        status: 0,
        byteLength: 0,
        cacheHit: false,
        fromRange: false,
        durationMs: Date.now() - started,
        path,
        error: msg(e),
      });
      return err(msg(e));
    }
  }

  function disconnectRepo(repoId: string): Promise<Result<void>> {
    registry.disconnect(repoId);
    return Promise.resolve(ok(undefined));
  }

  async function cacheStats(repoId: string): Promise<Result<CacheStats>> {
    try {
      return ok(await registry.stats(repoId));
    } catch (e) {
      return err(msg(e));
    }
  }

  async function clearCache(repoId?: string): Promise<Result<void>> {
    try {
      await registry.clear(repoId);
      return ok(undefined);
    } catch (e) {
      return err(msg(e));
    }
  }

  function exportToDataDir(
    _repoId: string,
    _entries: { path: string; b64: string }[],
  ): Promise<Result<ExportResult>> {
    // Exports are delivered as a browser download; writing into the plugin
    // data directory is not implemented (docs/KNOWN-LIMITATIONS.md).
    return Promise.resolve(
      err("export to the data directory is not supported"),
    );
  }

  function getConfig(): Promise<Result<Config>> {
    return Promise.resolve(ok({ ...limits }));
  }

  function setConfig(partial: Partial<Config>): Promise<Result<Config>> {
    for (const [key, value] of Object.entries(partial)) {
      if (
        key in limits &&
        typeof value === "number" &&
        Number.isFinite(value) &&
        value > 0
      ) {
        (limits as unknown as Record<string, number>)[key] = value;
      }
    }
    return Promise.resolve(ok({ ...limits }));
  }

  return {
    connectRepo,
    fetchGitPath,
    disconnectRepo,
    cacheStats,
    clearCache,
    exportToDataDir,
    getConfig,
    setConfig,
  };
}

/** The production RPC surface: the shared API minus the SDK-bound diagnostics. */
export type Backend = Omit<API, "echoBytes" | "probeHead">;
