/**
 * Builds a `GitFetcher` that routes every read through the Caido backend RPC.
 * It connects the repository once (lazily, on first read) to obtain a `repoId`,
 * then fetches by repoId so the backend caches, de-duplicates, and isolates by
 * auth context. The git engine and pack reader depend only on `GitFetcher`,
 * never on this module, so they stay testable headless.
 */
import type { AuthTemplate } from "shared";

import { type GitFetcher, rpcFetcher } from "./fetcher";

import type { FrontendSDK } from "@/types";

export function createBackendFetcher(
  sdk: FrontendSDK,
  baseUrl: string,
  auth?: AuthTemplate,
): GitFetcher {
  let repoIdPromise: Promise<string> | null = null;
  const getRepoId = (): Promise<string> =>
    (repoIdPromise ??= (async () => {
      const r = await sdk.backend.connectRepo(baseUrl, auth);
      if (r.kind !== "Ok") throw new Error(r.error);
      return r.value.repoId;
    })());

  return rpcFetcher(async (path, range) => {
    const repoId = await getRepoId();
    const result = await sdk.backend.fetchGitPath(repoId, path, range);
    if (result.kind !== "Ok") throw new Error(result.error);
    return result.value;
  });
}

/** A `GitFetcher` bound to an already-connected repo (no lazy connect). */
export function createRepoFetcher(
  sdk: FrontendSDK,
  repoId: string,
): GitFetcher {
  return rpcFetcher(async (path, range) => {
    const result = await sdk.backend.fetchGitPath(repoId, path, range);
    if (result.kind !== "Ok") throw new Error(result.error);
    return result.value;
  });
}
