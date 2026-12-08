/**
 * Production `RepoBackend` for the store: connects a repository through the
 * backend RPC (obtaining its repoId), then builds a git engine over a fetcher
 * bound to that repoId. Keeps the store free of any direct SDK dependency.
 */
import type { RepoBackend, StoreEngine } from "./repo";

import { createRepoFetcher } from "@/git/backendFetcher";
import { createEngine } from "@/git/engine";
import type { FrontendSDK } from "@/types";

export function createRepoBackend(sdk: FrontendSDK): RepoBackend {
  return {
    async connect(baseUrl, auth) {
      const r = await sdk.backend.connectRepo(baseUrl, auth);
      if (r.kind !== "Ok") throw new Error(r.error);
      const repoId = r.value.repoId;
      const engine: StoreEngine = createEngine(createRepoFetcher(sdk, repoId));
      return { repoId, engine };
    },
    async clearCache(repoId) {
      const r = await sdk.backend.clearCache(repoId);
      if (r.kind !== "Ok") throw new Error(r.error);
    },
  };
}
