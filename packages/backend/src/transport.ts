/**
 * Minimal HTTP transport over the Caido backend. Phase 1 proves that
 * `sdk.requests.send` reaches a target and returns raw bytes we can relay to
 * the frontend. The full cached/ranged transport (RawSend seam, dedup, cache)
 * lands in Phase 2 and builds on `sendRaw`.
 */
import { RequestSpec } from "caido:utils";
import type { SDK } from "caido:plugin";
import type { AuthTemplate, FetchResult } from "shared";

import { bytesToB64 } from "./util/bytes";

export type RawResponse = {
  status: number;
  headers: Record<string, string[]>;
  body: Uint8Array;
  /** True when the server answered a Range request with 206 Partial Content. */
  fromRange: boolean;
};

/**
 * Resolve the absolute URL of a `.git`-relative path under a user-supplied base.
 *
 * The frontend addresses files as `.git/<...>` (what isomorphic-git emits), so
 * the base is reduced to the repository's site root — a trailing `.git` or
 * `.git/` (and redundant slashes/whitespace) are stripped — and the path is
 * appended. A base pointing at `.git/`, at the repo root, or at a subpath all
 * resolve correctly, and `.git` is never doubled.
 */
export function resolveUrl(baseUrl: string, path: string): string {
  let base = baseUrl.trim().replace(/\/+$/, "");
  base = base.replace(/\/\.git$/i, "");
  const rel = path.replace(/^\/+/, "");
  return `${base}/${rel}`;
}

/**
 * Map an HTTP response to a `FetchResult`. Only 200 and 206 carry object bytes;
 * every other status (404, 403, 410, 5xx, a 3xx redirect, …) yields a null body
 * so the frontend fetcher reports ENOENT. This is load-bearing: the git engine
 * probes many non-existent paths and relies on "not found" to fall through
 * (loose → packed, ref → packed-refs). Feeding an error page's bytes to the
 * inflater instead produces "incorrect header check" and blocks the fallthrough.
 */
export function toFetchResult(
  status: number,
  body: Uint8Array,
  fromRange: boolean,
): FetchResult {
  const isContent = status === 200 || status === 206;
  const hasBody = isContent && body.length > 0;
  return {
    b64: hasBody ? bytesToB64(body) : null,
    status,
    byteLength: isContent ? body.length : 0,
    cacheHit: false,
    fromRange,
  };
}

/** Send a GET and return status, headers, and the raw response body bytes. */
export async function sendRaw(
  sdk: SDK,
  url: string,
  auth?: AuthTemplate,
  range?: [number, number],
): Promise<RawResponse> {
  const spec = new RequestSpec(url);
  if (auth?.headers) {
    for (const [name, value] of Object.entries(auth.headers)) {
      spec.setHeader(name, value);
    }
  }
  if (range) {
    spec.setHeader("Range", `bytes=${range[0]}-${range[1]}`);
  }
  const sent = await sdk.requests.send(spec);
  const response = sent.response;
  const body = response.getBody();
  const status = response.getCode();
  return {
    status,
    headers: response.getHeaders(),
    body: body ? body.toRaw() : new Uint8Array(0),
    fromRange: status === 206,
  };
}
