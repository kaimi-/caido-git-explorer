/**
 * A `RawSend` implementation over the local fixture server, for headless
 * transport tests. It mirrors two invariants the real Caido adapter must also
 * honor: it NEVER auto-follows redirects (redirect handling and cross-origin
 * credential stripping belong to the transport), and when a `maxBytes` hint is
 * given it refuses/aborts an oversized body — rejecting by Content-Length
 * before reading it, otherwise stopping the stream once it passes the cap.
 *
 * Node test environment only; never bundled into the plugin.
 */
import type { RawResponse, RawSend } from "../../packages/backend/src/transport";

function collectHeaders(res: Response): Record<string, string[]> {
  const headers: Record<string, string[]> = {};
  res.headers.forEach((value, key) => {
    headers[key] = [value];
  });
  return headers;
}

export function fakeSend(): RawSend {
  return async (req): Promise<RawResponse> => {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      redirect: "manual",
    });
    const headers = collectHeaders(res);
    const finalUrl = req.url;
    const max = req.maxBytes;

    // Reject before buffering: Content-Length already exceeds the cap.
    if (max !== undefined) {
      const cl = res.headers.get("content-length");
      if (cl !== null && Number(cl) > max) {
        await res.body?.cancel();
        return { status: res.status, headers, bytes: new Uint8Array(0), finalUrl, aborted: true };
      }
      // Stream with the cap, aborting if the body runs past it.
      if (res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (total > max) {
            await reader.cancel();
            return { status: res.status, headers, bytes: new Uint8Array(0), finalUrl, aborted: true };
          }
          chunks.push(value);
        }
        const bytes = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) {
          bytes.set(c, off);
          off += c.length;
        }
        return { status: res.status, headers, bytes, finalUrl };
      }
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    return { status: res.status, headers, bytes, finalUrl };
  };
}
