/**
 * Pure presentation logic for the repository toolbar, extracted so it can be
 * unit-tested headless (the `.vue` is a thin binding over these helpers).
 */
import type { ConnectionState, RepoState } from "@/state/repo";

/** Coerce any site/base input into a canonical `<site>/.git/` base. */
export function normalizeBaseUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  // Resolve through the URL parser so "." / ".." / redundant-slash segments in
  // the path collapse before we append `.git` — otherwise a base like
  // "https://host/test/." leaks a "/./" into every request URL.
  let origin = "";
  let path = trimmed;
  try {
    const u = new URL(trimmed);
    origin = u.origin;
    path = u.pathname;
  } catch {
    // Not a full URL (e.g. no scheme): treat the whole string as path-ish.
    origin = "";
    path = trimmed;
  }
  path = path.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  if (!/\.git$/i.test(path)) path = `${path}/.git`;
  return `${origin}${path}/`;
}

/** Short form of an object id (default 7 hex chars). */
export function shortOid(oid: string | undefined, n = 7): string {
  return oid !== undefined ? oid.slice(0, n) : "";
}

function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Connect is disabled while a connection is in flight or the URL is invalid. */
export function connectDisabled(
  status: ConnectionState["status"],
  url: string,
): boolean {
  if (status === "connecting") return true;
  return !isHttpUrl(url.trim());
}

export type Chip = {
  label: string;
  severity: "secondary" | "info" | "success" | "danger";
};

/** Map a connection state to a status chip (label + PrimeVue severity). */
export function statusChip(connection: ConnectionState): Chip {
  switch (connection.status) {
    case "connecting":
      return { label: "Connecting…", severity: "info" };
    case "connected":
      return { label: "Connected", severity: "success" };
    case "error":
      return {
        label: `Error: ${connection.message ?? "unknown"}`,
        severity: "danger",
      };
    default:
      return { label: "Disconnected", severity: "secondary" };
  }
}

/** The HEAD summary shown when connected: short ref name + short oid. */
export function headSummary(
  repo: Pick<RepoState, "headRef" | "headOid"> | undefined,
): { ref: string; shortOid: string } | undefined {
  if (!repo) return undefined;
  const ref =
    repo.headRef !== undefined && repo.headRef !== ""
      ? repo.headRef.replace(/^refs\/(heads|tags)\//, "")
      : "(detached)";
  return { ref, shortOid: shortOid(repo.headOid) };
}
