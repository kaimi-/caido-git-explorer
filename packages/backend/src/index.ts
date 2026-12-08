import {
  type Backend,
  createBackend,
  echoBytes,
  type Emit,
  probeHead,
} from "./api";
import { createCache } from "./cache";
import { createRegistry } from "./repos";
import { createSdkRawSend, createTransport } from "./transport";
import type { BackendSDK } from "./types";
import { DEFAULT_LIMITS, type Limits } from "./util/limits";

export function init(sdk: BackendSDK) {
  // The caps the transport and cache read live, so `setConfig` takes effect.
  const limits: Limits = { ...DEFAULT_LIMITS };

  const transport = createTransport(createSdkRawSend(sdk), limits);
  const dataDir = sdk.meta.path();
  const emit: Emit = (
    event: "fetch:log" | "fetch:progress",
    payload: unknown,
  ) => (sdk.api.send as (e: string, p: unknown) => void)(event, payload);

  // `sdk.meta.db()` is async; build the cache/registry/backend once it resolves
  // and have every registered handler await it. Registration itself is sync.
  let backend: Backend | null = null;
  const ready = (async () => {
    const db = await sdk.meta.db();
    const cache = createCache(db, dataDir, limits);
    const registry = createRegistry(transport, cache, limits);
    backend = createBackend({ registry, emit, limits });
  })();

  // Bind a backend method into an SDK-registered handler (drops the injected sdk
  // arg, waits for async init). Errors during init surface as a rejected call.
  const bind =
    <A extends unknown[], R>(
      pick: (b: Backend) => (...args: A) => Promise<R>,
    ) =>
    async (_sdk: BackendSDK, ...args: A): Promise<R> => {
      await ready;
      return pick(backend!)(...args);
    };

  // Diagnostics (Phase 1): SDK-independent binary relay + direct HEAD probe.
  sdk.api.register("echoBytes", echoBytes);
  sdk.api.register("probeHead", probeHead);

  // Production contract (spec §5/§6).
  sdk.api.register(
    "connectRepo",
    bind((b) => b.connectRepo),
  );
  sdk.api.register(
    "fetchGitPath",
    bind((b) => b.fetchGitPath),
  );
  sdk.api.register(
    "disconnectRepo",
    bind((b) => b.disconnectRepo),
  );
  sdk.api.register(
    "cacheStats",
    bind((b) => b.cacheStats),
  );
  sdk.api.register(
    "clearCache",
    bind((b) => b.clearCache),
  );
  sdk.api.register(
    "exportToDataDir",
    bind((b) => b.exportToDataDir),
  );
  sdk.api.register(
    "getConfig",
    bind((b) => b.getConfig),
  );
  sdk.api.register(
    "setConfig",
    bind((b) => b.setConfig),
  );
}
