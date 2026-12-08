/**
 * Minimal HTTP transport over the Caido backend. Phase 1 proves that
 * `sdk.requests.send` reaches a target and returns raw bytes we can relay to
 * the frontend. The full cached/ranged transport (RawSend seam, dedup, cache)
 * lands in Phase 2 and builds on `sendRaw`.
 */
import { RequestSpec } from "caido:utils";
import type { SDK } from "caido:plugin";
import type { AuthTemplate } from "shared";

export type RawResponse = {
  status: number;
  headers: Record<string, string[]>;
  body: Uint8Array;
};

/**
 * Derive the URL of a `.git` file under a user-supplied base. Forgiving for the
 * Diagnostics panel: a base already pointing at `.git/` is used as-is, otherwise
 * `.git/` is appended. The authoritative URL layer arrives in Phase 2.
 */
export function gitFileUrl(baseUrl: string, path: string): string {
  let base = baseUrl.trim();
  if (!base.endsWith("/")) base += "/";
  if (/\.git\/$/i.test(base)) return base + path;
  return base + ".git/" + path;
}

/** Send a GET and return status, headers, and the raw response body bytes. */
export async function sendRaw(
  sdk: SDK,
  url: string,
  auth?: AuthTemplate,
): Promise<RawResponse> {
  const spec = new RequestSpec(url);
  if (auth?.headers) {
    for (const [name, value] of Object.entries(auth.headers)) {
      spec.setHeader(name, value);
    }
  }
  const sent = await sdk.requests.send(spec);
  const response = sent.response;
  const body = response.getBody();
  return {
    status: response.getCode(),
    headers: response.getHeaders(),
    body: body ? body.toRaw() : new Uint8Array(0),
  };
}
