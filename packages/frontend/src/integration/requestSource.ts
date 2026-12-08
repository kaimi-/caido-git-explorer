import type { AuthTemplate } from "shared";

/**
 * Pure helpers for the "open repository from this request" and "send to Replay"
 * integrations. They turn a selected Caido HTTP request into a `.git/` base URL,
 * an auth template (reusing only credential headers), and the raw request text
 * for a single object fetch. Keeping them pure makes them unit-testable without
 * the Caido SDK; `integration/index` adapts the live request objects to these.
 */
export type RequestInfo = {
  host: string;
  port: number;
  isTls: boolean;
  path: string;
};

/** Build the repository `.git/` base URL from a selected request. */
export function deriveGitBaseUrl(req: RequestInfo): string {
  const scheme = req.isTls ? "https" : "http";
  const defaultPort = req.isTls ? 443 : 80;
  const authority =
    req.port === defaultPort ? req.host : `${req.host}:${req.port}`;
  const origin = `${scheme}://${authority}`;
  // If the request already points inside a .git directory, root the repo there
  // (handles repos exposed under a subpath); otherwise use the origin root.
  const marker = "/.git/";
  const idx = req.path.indexOf(marker);
  if (idx >= 0) return origin + req.path.slice(0, idx + marker.length);
  return origin + "/.git/";
}

/** Parse headers out of a raw HTTP request (request line skipped). */
export function parseRawHeaders(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = raw.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === "") break; // end of headers
    const c = line.indexOf(":");
    if (c <= 0) continue;
    const name = line.slice(0, c).trim();
    const value = line.slice(c + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

/**
 * Keep only credential headers (Authorization, Cookie) so the repository fetches
 * can reuse the session — never the whole header set, which could leak unrelated
 * context. The backend confines these to the repository's own origin.
 */
export function deriveAuthTemplate(
  headers: Record<string, string>,
): AuthTemplate | undefined {
  const picked: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (/^(authorization|cookie)$/i.test(k)) picked[k] = v;
  }
  return Object.keys(picked).length > 0 ? { headers: picked } : undefined;
}

/** Connection info for Replay's `createSession`, derived from a base URL. */
export function connectionInfoFor(baseUrl: string): {
  host: string;
  port: number;
  isTLS: boolean;
} {
  const u = new URL(baseUrl);
  const isTLS = u.protocol === "https:";
  return {
    host: u.hostname,
    port: u.port ? Number(u.port) : isTLS ? 443 : 80,
    isTLS,
  };
}

/** Raw HTTP/1.1 GET request text for a full URL, with credential headers. */
export function buildRawRequest(fullUrl: string, auth?: AuthTemplate): string {
  const u = new URL(fullUrl);
  const target = u.pathname + u.search;
  const lines = [`GET ${target} HTTP/1.1`, `Host: ${u.host}`, "Accept: */*"];
  for (const [k, v] of Object.entries(auth?.headers ?? {}))
    lines.push(`${k}: ${v}`);
  lines.push("Connection: close");
  return lines.join("\r\n") + "\r\n\r\n";
}

/** Raw HTTP/1.1 request text for fetching one `.git`-relative object path. */
export function buildObjectRequestRaw(
  baseUrl: string,
  objectPath: string,
  auth?: AuthTemplate,
): string {
  const base = baseUrl.endsWith("/") ? baseUrl : baseUrl + "/";
  const u = new URL(objectPath.replace(/^\//, ""), base);
  return buildRawRequest(u.toString(), auth);
}
