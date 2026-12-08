/**
 * Local static HTTP server for exposed-`.git/` integration tests.
 *
 * Serves a fixture directory and models the quirks real targets exhibit:
 * optional directory listing, optional HTTP Range support, optional auth, an
 * optional HTML catch-all for missing files (SPA/error-page masquerade), and
 * an optional cross-origin redirect to a second origin. Every request is
 * recorded so tests can assert exactly which objects were fetched (the basis
 * for proving lazy loading).
 *
 * Node test environment only; never bundled into the plugin.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import { AddressInfo } from "node:net";

export type ServerAuth = { header: string; value: string };

export type ServerOpts = {
  root: string;
  /** Serve an HTML directory index for directory paths (default: false → 404). */
  directoryListing?: boolean;
  /** Honor `Range` requests with 206 partial responses (default: false → 200 full). */
  range?: boolean;
  /** Require this header/value on every request (401 otherwise). */
  auth?: ServerAuth;
  /** Return a 200 HTML page for missing files instead of 404 (error-page masquerade). */
  htmlCatchAll?: boolean;
  /** Serve corrupt (truncated) bytes for paths matching this predicate. */
  corrupt?: (path: string) => boolean;
  /** Redirect (302) requests whose path starts with this prefix to the other origin. */
  redirectCrossOrigin?: string;
  /** Return a 302 Location (absolute or relative) for a path, or null for none. */
  locationFor?: (urlPath: string) => string | null;
  /** Omit the Content-Length header for matching paths (models chunked/unknown size). */
  omitContentLength?: (urlPath: string) => boolean;
  /** Fixed listen port (default 0 = ephemeral). Used by the dev serve helper. */
  port?: number;
  /** Delay every response by this many ms (models a slow server, for cancellation tests). */
  delayMs?: number;
};

export type RequestRecord = {
  method: string;
  path: string;
  range?: string;
  status: number;
  authorization?: string;
};

export type FixtureServer = {
  url: string;
  /** A second origin (different port); present when `redirectCrossOrigin` is set. */
  otherOriginUrl?: string;
  requests: () => RequestRecord[];
  /** Requests received by the second (cross-origin) server. */
  otherRequests: () => RequestRecord[];
  reset: () => void;
  stop: () => Promise<void>;
};

function safeJoin(root: string, urlPath: string): string | null {
  const decoded = decodeURIComponent(urlPath.split("?")[0] ?? "");
  const rel = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, "");
  const abs = join(root, rel);
  if (!abs.startsWith(root)) return null;
  return abs;
}

function listen(server: Server, port = 0): Promise<number> {
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
}

export async function startServer(opts: ServerOpts): Promise<FixtureServer> {
  const records: RequestRecord[] = [];
  const otherRecords: RequestRecord[] = [];

  // Optional second origin (same root) used as a cross-origin redirect target.
  let other: Server | undefined;
  let otherOriginUrl: string | undefined;
  if (opts.redirectCrossOrigin) {
    other = createServer((req, res) => handle(req, res, false));
    const otherPort = await listen(other);
    otherOriginUrl = `http://127.0.0.1:${otherPort}`;
  }

  const main = createServer((req, res) => handle(req, res, true));
  const port = await listen(main, opts.port ?? 0);
  const url = `http://127.0.0.1:${port}`;

  function handle(req: IncomingMessage, res: ServerResponse, isMain: boolean): void {
    const urlPath = req.url ?? "/";
    const rec: RequestRecord = {
      method: req.method ?? "GET",
      path: urlPath,
      range: req.headers["range"],
      status: 0,
      authorization: req.headers["authorization"] as string | undefined,
    };
    // Main and other-origin requests are recorded separately so a test can
    // assert, e.g., that no auth header leaked to the cross-origin target.
    (isMain ? records : otherRecords).push(rec);

    const finish = (status: number, headers: Record<string, string>, body?: Buffer) => {
      rec.status = status;
      const write = () => {
        res.writeHead(status, headers);
        res.end(body);
      };
      if (opts.delayMs && opts.delayMs > 0) setTimeout(write, opts.delayMs);
      else write();
    };

    // Auth gate
    if (opts.auth) {
      const got = req.headers[opts.auth.header.toLowerCase()];
      if (got !== opts.auth.value) {
        finish(401, { "content-type": "text/plain" }, Buffer.from("unauthorized"));
        return;
      }
    }

    // Arbitrary redirect (same-origin relative, or any absolute Location)
    if (isMain && opts.locationFor) {
      const loc = opts.locationFor(urlPath);
      if (loc) {
        finish(302, { location: loc });
        return;
      }
    }

    // Cross-origin redirect
    if (isMain && opts.redirectCrossOrigin && urlPath.startsWith(opts.redirectCrossOrigin)) {
      finish(302, { location: `${otherOriginUrl}${urlPath}` });
      return;
    }

    const abs = safeJoin(opts.root, urlPath);
    if (!abs) {
      finish(400, { "content-type": "text/plain" }, Buffer.from("bad path"));
      return;
    }

    const isDir = urlPath.endsWith("/") || (existsSync(abs) && statSync(abs).isDirectory());
    if (isDir) {
      if (opts.directoryListing && existsSync(abs)) {
        const entries = readdirSync(abs, { withFileTypes: true });
        const links = entries
          .map((e) => {
            const name = e.isDirectory() ? `${e.name}/` : e.name;
            return `<a href="${name}">${name}</a>`;
          })
          .join("\n");
        finish(200, { "content-type": "text/html" }, Buffer.from(`<html><body>\n${links}\n</body></html>`));
      } else {
        finish(404, { "content-type": "text/plain" }, Buffer.from("not found"));
      }
      return;
    }

    if (!existsSync(abs)) {
      if (opts.htmlCatchAll) {
        finish(200, { "content-type": "text/html" }, Buffer.from("<html><body>Not Found</body></html>"));
      } else {
        finish(404, { "content-type": "text/plain" }, Buffer.from("not found"));
      }
      return;
    }

    let data = readFileSync(abs);
    if (opts.corrupt && opts.corrupt(urlPath)) {
      data = data.subarray(0, Math.min(3, data.length));
    }

    const rangeHeader = req.headers["range"];
    if (opts.range && typeof rangeHeader === "string") {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (m) {
        const start = m[1] === "" ? 0 : parseInt(m[1]!, 10);
        const end = m[2] === "" ? data.length - 1 : Math.min(parseInt(m[2]!, 10), data.length - 1);
        if (start <= end) {
          const slice = data.subarray(start, end + 1);
          finish(206, {
            "content-type": "application/octet-stream",
            "accept-ranges": "bytes",
            "content-range": `bytes ${start}-${end}/${data.length}`,
            "content-length": String(slice.length),
          }, slice);
          return;
        }
      }
    }

    const headers: Record<string, string> = {
      "content-type": "application/octet-stream",
    };
    if (!(opts.omitContentLength && opts.omitContentLength(urlPath))) {
      headers["content-length"] = String(data.length);
    }
    if (opts.range) headers["accept-ranges"] = "bytes";
    finish(200, headers, data);
  }

  return {
    url,
    otherOriginUrl,
    requests: () => records.slice(),
    otherRequests: () => otherRecords.slice(),
    reset: () => {
      records.length = 0;
      otherRecords.length = 0;
    },
    stop: () =>
      Promise.all(
        [main, other].filter((s): s is Server => Boolean(s)).map(
          (s) => new Promise<void>((resolve) => s.close(() => resolve())),
        ),
      ).then(() => undefined),
  };
}
