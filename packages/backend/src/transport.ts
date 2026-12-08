/**
 * HTTP transport for the Git Explorer backend.
 *
 * The transport depends only on a `RawSend` function (the seam), never on the
 * Caido SDK directly, so it is fully testable headless with `fakeSend` over the
 * fixture server. The real `sdk.requests.send` adapter is wired in Task 2.7.
 * `fetchPath` turns a `.git`-relative path into one send and maps the response
 * to a `FetchOutcome`; redirect/HTML guards (2.3), size caps (2.4), caching
 * (2.5) and dedup (2.6) layer on top.
 */
import { RequestSpec } from "caido:utils";
import type { SDK } from "caido:plugin";
import type { AuthTemplate, FetchResult } from "shared";

import { bytesToB64 } from "./util/bytes";

/** A single outbound request. By contract a `RawSend` NEVER follows redirects. */
export type RawRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
};

/** A raw HTTP response surfaced by a `RawSend`. */
export type RawResponse = {
  status: number;
  headers: Record<string, string[]>;
  bytes: Uint8Array;
  /** The URL actually requested (redirects are not followed by the sender). */
  finalUrl: string;
};

/** The transport's one dependency: perform one HTTP request, follow no redirect. */
export type RawSend = (req: RawRequest) => Promise<RawResponse>;

export type TransportCfg = {
  /** Reject/stop responses larger than this many bytes (enforced in Task 2.4). */
  maxResponseBytes: number;
};

export type FetchOptions = {
  range?: [number, number];
};

/** The transport's result for one `.git`-relative path. */
export type FetchOutcome = {
  bytes: Uint8Array | null;
  status: number;
  headers: Record<string, string[]>;
  byteLength: number;
  fromRange: boolean;
  /** Set when a response could not be a git object (HTML/redirect/too large). */
  notAnObject?: boolean;
  error?: string;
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

const isContentStatus = (status: number): boolean =>
  status === 200 || status === 206;

/** Build a transport bound to a `RawSend` and config. */
export function createTransport(send: RawSend, _cfg: TransportCfg) {
  async function fetchPath(
    baseUrl: string,
    path: string,
    opts: FetchOptions = {},
  ): Promise<FetchOutcome> {
    const url = resolveUrl(baseUrl, path);
    const headers: Record<string, string> = {};
    if (opts.range) {
      headers["Range"] = `bytes=${opts.range[0]}-${opts.range[1]}`;
    }

    const res = await send({ url, method: "GET", headers });
    const fromRange = res.status === 206;
    const content = isContentStatus(res.status);
    return {
      bytes: content && res.bytes.length > 0 ? res.bytes : null,
      status: res.status,
      headers: res.headers,
      byteLength: content ? res.bytes.length : 0,
      fromRange,
    };
  }

  /**
   * Does the server honor a Range request for `path` (answer 206)? Used to
   * decide between the ranged pack reader and the whole-pack fallback. A single
   * one-byte probe; many servers lie in `Accept-Ranges`, so we test for real.
   */
  async function probeRange(baseUrl: string, path: string): Promise<boolean> {
    const r = await fetchPath(baseUrl, path, { range: [0, 0] });
    return r.fromRange;
  }

  return { fetchPath, probeRange };
}

/**
 * Map an HTTP response to the RPC `FetchResult` (base64 body). Only 200 and 206
 * carry object bytes; every other status yields a null body so the frontend
 * fetcher reports ENOENT. Load-bearing: the git engine probes many non-existent
 * paths and relies on "not found" to fall through (loose → packed,
 * ref → packed-refs). Feeding an error page's bytes to the inflater instead
 * produces "incorrect header check" and blocks the fallthrough.
 */
export function toFetchResult(
  status: number,
  body: Uint8Array,
  fromRange: boolean,
): FetchResult {
  const hasBody = isContentStatus(status) && body.length > 0;
  return {
    b64: hasBody ? bytesToB64(body) : null,
    status,
    byteLength: isContentStatus(status) ? body.length : 0,
    cacheHit: false,
    fromRange,
  };
}

/**
 * Legacy direct sender used by the Phase 1 diagnostics (`probeHead`, uncached
 * `fetchGitPath`). Superseded by the `RawSend` adapter in Task 2.7.
 */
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
  return {
    status: response.getCode(),
    headers: response.getHeaders(),
    bytes: body ? body.toRaw() : new Uint8Array(0),
    finalUrl: url,
  };
}
