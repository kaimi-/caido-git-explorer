/**
 * Builds a `GitFetcher` that routes every read through the Caido backend RPC
 * (`fetchGitPath`). This is the production wiring of the fetcher seam; the git
 * engine and pack reader depend only on `GitFetcher`, never on this module, so
 * they stay testable headless.
 */
import type { FrontendSDK } from "@/types";

import { rpcFetcher, type GitFetcher } from "./fetcher";

export function createBackendFetcher(sdk: FrontendSDK, baseUrl: string): GitFetcher {
  return rpcFetcher(async (path, range) => {
    const result = await sdk.backend.fetchGitPath(baseUrl, path, range);
    if (result.kind !== "Ok") throw new Error(result.error);
    return result.value;
  });
}
