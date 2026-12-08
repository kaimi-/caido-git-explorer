import type { DefinePluginPackageSpec } from "@caido/sdk-shared";

import type { API } from "./api";
import type { Events } from "./events";

export { type Result, ok, err } from "./result";
export type {
  API,
  AuthTemplate,
  HeadProbe,
  FetchResult,
  RepoHandle,
  CacheStats,
  Config,
  ExportResult,
} from "./api";
export type { Events, FetchLog, FetchProgress } from "./events";

export type Spec = DefinePluginPackageSpec<{
  manifestId: "git-explorer";
  api: API;
  events: Events;
}>;
