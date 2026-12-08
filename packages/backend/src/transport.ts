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
import type { SDK } from "caido:plugin";
import { RequestSpec } from "caido:utils";
import type { AuthTemplate, FetchResult } from "shared";

import { type AuthContext, sameOrigin, stripIfCrossOrigin } from "./auth";
import { bytesToB64 } from "./util/bytes";

/** A single outbound request. By contract a `RawSend` NEVER follows redirects. */
export type RawRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  /** Hint: a streaming sender should stop/abort once the body exceeds this. */
  maxBytes?: number;
};

/** A raw HTTP response surfaced by a `RawSend`. */
export type RawResponse = {
  status: number;
  headers: Record<string, string[]>;
  bytes: Uint8Array;
  /** The URL actually requested (redirects are not followed by the sender). */
  finalUrl: string;
  /** Set when the sender stopped early because the body exceeded `maxBytes`. */
  aborted?: boolean;
};

/** The transport's one dependency: perform one HTTP request, follow no redirect. */
export type RawSend = (req: RawRequest) => Promise<RawResponse>;

export type TransportCfg = {
  /** Reject/stop responses larger than this many bytes (enforced in Task 2.4). */
  maxResponseBytes: number;
};

export type FetchOptions = {
  range?: [number, number];
  auth?: AuthContext;
};

/** The transport's result for one `.git`-relative path. */
export type FetchOutcome = {
  /** Object bytes; undefined when the path is not available. */
  bytes: Uint8Array | undefined;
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
  const joined = `${base}/${rel}`;
  // Normalize through the URL parser so stray "." / ".." / "//" segments in the
  // user-supplied base collapse (a base ending in "/." otherwise produced
  // https://host/test/./.git/HEAD). Fall back to the raw join if unparseable.
  try {
    return new URL(joined).toString();
  } catch {
    return joined;
  }
}

const isContentStatus = (status: number): boolean =>
  status === 200 || status === 206;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Case-insensitive lookup of the first value of a header. */
function header(
  headers: Record<string, string[]>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) return headers[k]?.[0];
  }
  return undefined;
}

/** Case-insensitive ASCII prefix match on raw bytes (no TextDecoder needed). */
function startsWithAsciiCI(
  bytes: Uint8Array,
  start: number,
  needle: string,
): boolean {
  for (let j = 0; j < needle.length; j++) {
    const b = bytes[start + j];
    if (b === undefined) return false;
    const lower = b >= 0x41 && b <= 0x5a ? b + 0x20 : b;
    if (lower !== needle.charCodeAt(j)) return false;
  }
  return true;
}

/**
 * A git file never legitimately comes back as HTML. A `text/html` content-type
 * or a body that opens with an HTML marker means an error page / SPA catch-all,
 * not an object. (Raw git bytes start with zlib 0x78, `PACK`, `0xff`, or ASCII
 * like `ref:`/`[core]`/hex — never `<`.)
 */
function looksLikeHtml(
  headers: Record<string, string[]>,
  bytes: Uint8Array,
): boolean {
  const ctype = header(headers, "content-type") ?? "";
  if (/text\/html/i.test(ctype)) return true;
  let i = 0;
  while (
    i < bytes.length &&
    (bytes[i] === 0x20 ||
      bytes[i] === 0x09 ||
      bytes[i] === 0x0a ||
      bytes[i] === 0x0d)
  )
    i++;
  if (bytes[i] !== 0x3c) return false; // not '<'
  return (
    startsWithAsciiCI(bytes, i, "<!doctype html") ||
    startsWithAsciiCI(bytes, i, "<html") ||
    startsWithAsciiCI(bytes, i, "<head") ||
    startsWithAsciiCI(bytes, i, "<body")
  );
}

function resolveLocation(loc: string, base: string): string | undefined {
  try {
    return new URL(loc, base).toString();
  } catch {
    return undefined;
  }
}

/** The transport's interface: one `.git`-relative fetch, and a Range probe. */
export type Transport = {
  fetchPath: (
    baseUrl: string,
    path: string,
    opts?: FetchOptions,
  ) => Promise<FetchOutcome>;
  probeRange: (baseUrl: string, path: string) => Promise<boolean>;
};

/** Build a transport bound to a `RawSend` and config. */
export function createTransport(send: RawSend, cfg: TransportCfg): Transport {
  function notAnObject(res: RawResponse): FetchOutcome {
    return {
      bytes: undefined,
      status: res.status,
      headers: res.headers,
      byteLength: 0,
      fromRange: false,
      notAnObject: true,
    };
  }

  function tooLarge(res: RawResponse): FetchOutcome {
    return {
      bytes: undefined,
      status: res.status,
      headers: res.headers,
      byteLength: 0,
      fromRange: false,
      error: `response exceeds max size of ${cfg.maxResponseBytes} bytes`,
    };
  }

  /** Reject (before using any bytes) a response too large to accept. */
  function overCap(res: RawResponse): boolean {
    if (res.aborted === true) return true;
    const cl = header(res.headers, "content-length");
    if (cl !== undefined && Number(cl) > cfg.maxResponseBytes) return true;
    return res.bytes.length > cfg.maxResponseBytes;
  }

  async function sendOnce(
    url: string,
    opts: FetchOptions,
  ): Promise<RawResponse> {
    // Auth headers are applied ONLY when the target is same-origin with the
    // auth context — they are stripped on any cross-origin hop.
    const headers: Record<string, string> = {
      ...stripIfCrossOrigin(opts.auth, url),
    };
    if (opts.range)
      headers["Range"] = `bytes=${opts.range[0]}-${opts.range[1]}`;
    return send({
      url,
      method: "GET",
      headers,
      maxBytes: cfg.maxResponseBytes,
    });
  }

  async function fetchPath(
    baseUrl: string,
    path: string,
    opts: FetchOptions = {},
  ): Promise<FetchOutcome> {
    const url = resolveUrl(baseUrl, path);
    let res = await sendOnce(url, opts);

    // Redirects are never auto-followed by the sender. We follow at most one,
    // and only when it stays on the same origin; a cross-origin redirect is not
    // followed (and auth would be stripped anyway).
    if (REDIRECT_STATUSES.has(res.status)) {
      const loc = header(res.headers, "location");
      const target = loc !== undefined ? resolveLocation(loc, url) : undefined;
      if (target === undefined || !sameOrigin(url, target))
        return notAnObject(res);
      res = await sendOnce(target, opts);
      if (REDIRECT_STATUSES.has(res.status)) return notAnObject(res);
    }

    if (overCap(res)) return tooLarge(res);

    const content = isContentStatus(res.status);
    if (content && looksLikeHtml(res.headers, res.bytes))
      return notAnObject(res);

    const fromRange = res.status === 206;
    return {
      bytes: content && res.bytes.length > 0 ? res.bytes : undefined,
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
 * carry object bytes; every other status yields no body so the frontend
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
    b64: hasBody ? bytesToB64(body) : undefined,
    status,
    byteLength: isContentStatus(status) ? body.length : 0,
    cacheHit: false,
    fromRange,
  };
}

/**
 * Production `RawSend`: one GET through `sdk.requests.send`, never following
 * redirects (the transport owns redirect policy). `sdk.requests.send` buffers
 * the whole body, so `maxBytes` is advisory here — the transport's post-receipt
 * size check (Task 2.4) is what rejects an oversized response.
 */
export function createSdkRawSend(sdk: SDK): RawSend {
  return async (req) => {
    const spec = new RequestSpec(req.url);
    for (const [name, value] of Object.entries(req.headers)) {
      spec.setHeader(name, value);
    }
    const sent = await sdk.requests.send(spec);
    const response = sent.response;
    const body = response.getBody();
    return {
      status: response.getCode(),
      headers: response.getHeaders(),
      bytes: body ? body.toRaw() : new Uint8Array(0),
      finalUrl: req.url,
    };
  };
}

/**
 * Legacy direct sender used by the Phase 1 diagnostics (`probeHead`).
 * Production reads use `createSdkRawSend` + the transport + registry.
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
