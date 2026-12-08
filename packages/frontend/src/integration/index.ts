import type { FrontendSDK } from "../types";

import { requestOpen } from "./openSignal";
import {
  deriveAuthTemplate,
  deriveGitBaseUrl,
  parseRawHeaders,
  type RequestInfo,
} from "./requestSource";

/**
 * Caido context-menu / command-palette integration (spec §5). Adds an "Open Git
 * repository from request" command to the Request pane and request-table rows:
 * it derives the `.git/` base URL and reuses the request's credential headers,
 * then navigates to the Git Explorer page, which connects to that repository.
 *
 * The live Caido request objects expose getters; we read them defensively so a
 * missing getter degrades to "open at the origin root, no auth" rather than
 * throwing. The URL/auth derivation itself is the unit-tested `requestSource`.
 */
type CaidoRequestLike = {
  getHost?: () => string;
  getPort?: () => number;
  getTls?: () => boolean;
  getIsTls?: () => boolean;
  getPath?: () => string;
  getRaw?: () => unknown;
};

function readInfo(r: CaidoRequestLike): RequestInfo | undefined {
  try {
    const host = r.getHost?.();
    if (host === undefined || host === "") return undefined;
    const isTls = r.getTls?.() ?? r.getIsTls?.() ?? false;
    const port = r.getPort?.() ?? (isTls ? 443 : 80);
    const path = r.getPath?.() ?? "/";
    return { host, port, isTls, path };
  } catch {
    return undefined;
  }
}

function readRaw(r: CaidoRequestLike): string | undefined {
  try {
    const raw = r.getRaw?.();
    if (typeof raw === "string") return raw;
    if (
      typeof raw === "object" &&
      raw !== null &&
      typeof (raw as { toText?: unknown }).toText === "function"
    ) {
      return (raw as { toText: () => string }).toText();
    }
  } catch {
    /* ignore — auth is best-effort */
  }
  return undefined;
}

const OPEN_COMMAND = "git-explorer.open-from-request";

export function registerIntegrations(sdk: FrontendSDK): void {
  sdk.commands.register(OPEN_COMMAND, {
    name: "Open Git repository from request",
    group: "Git Explorer",
    run: (context) => {
      let req: CaidoRequestLike | undefined;
      if (context.type === "RequestRowContext") {
        req = context.requests?.[0] as CaidoRequestLike | undefined;
      } else if (context.type === "RequestContext") {
        req = context.request as CaidoRequestLike | undefined;
      }
      if (!req) return;
      const info = readInfo(req);
      if (!info) return;
      const baseUrl = deriveGitBaseUrl(info);
      const raw = readRaw(req);
      const auth =
        raw !== undefined && raw !== ""
          ? deriveAuthTemplate(parseRawHeaders(raw))
          : undefined;
      requestOpen({ baseUrl, auth });
      sdk.navigation.goTo("/git-explorer");
    },
  });

  sdk.menu.registerItem({
    type: "Request",
    commandId: OPEN_COMMAND,
    leadingIcon: "fas fa-code-branch",
  });
  sdk.menu.registerItem({
    type: "RequestRow",
    commandId: OPEN_COMMAND,
    leadingIcon: "fas fa-code-branch",
  });
}
