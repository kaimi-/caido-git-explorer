import { echoBytes, fetchGitPath, generateRandomString, probeHead } from "./api";
import type { BackendSDK } from "./types";

export function init(sdk: BackendSDK) {
  sdk.api.register("generateRandomString", generateRandomString);
  sdk.api.register("echoBytes", echoBytes);
  sdk.api.register("probeHead", probeHead);
  sdk.api.register("fetchGitPath", fetchGitPath);
}
