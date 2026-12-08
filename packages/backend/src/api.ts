import type { SDK } from "caido:plugin";
import type { AuthTemplate, HeadProbe, Result } from "shared";
import { err, ok } from "shared";

import { gitFileUrl, sendRaw } from "./transport";
import { b64ToBytes, bytesToB64 } from "./util/bytes";

export function generateRandomString(sdk: SDK, length: number): Result<string> {
  const value = Math.random()
    .toString(36)
    .substring(2, length + 2);
  sdk.console.log(`Generating random string: ${value}`);
  return ok(value);
}

/**
 * Decode a base64 payload and re-encode it, proving binary bytes survive the
 * JSON RPC boundary intact. Used by the Diagnostics panel at the Phase 1 live
 * checkpoint; it does not touch the SDK.
 */
export function echoBytes(_sdk: SDK, b64: string): Result<string> {
  return ok(bytesToB64(b64ToBytes(b64)));
}

/**
 * Fetch `<base>/.git/HEAD` through the Caido backend and return its status,
 * headers, and base64 body. Proves the transport + binary relay end to end.
 */
export async function probeHead(
  sdk: SDK,
  baseUrl: string,
  auth?: AuthTemplate,
): Promise<Result<HeadProbe>> {
  try {
    const res = await sendRaw(sdk, gitFileUrl(baseUrl, "HEAD"), auth);
    return ok({
      status: res.status,
      headers: res.headers,
      b64: res.body.length > 0 ? bytesToB64(res.body) : null,
    });
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}
