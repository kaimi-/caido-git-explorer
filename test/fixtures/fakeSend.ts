/**
 * A `RawSend` implementation over the local fixture server, for headless
 * transport tests. It mirrors the one invariant the real Caido adapter must
 * also honor: it NEVER auto-follows redirects (redirect handling and
 * cross-origin credential stripping belong to the transport, not the sender).
 *
 * Node test environment only; never bundled into the plugin.
 */
import type { RawResponse, RawSend } from "../../packages/backend/src/transport";

export function fakeSend(): RawSend {
  return async (req) => {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      redirect: "manual",
    });
    const bytes = new Uint8Array(await res.arrayBuffer());
    const headers: Record<string, string[]> = {};
    res.headers.forEach((value, key) => {
      headers[key] = [value];
    });
    return { status: res.status, headers, bytes, finalUrl: req.url };
  };
}
