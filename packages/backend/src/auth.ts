/**
 * Authentication context handling.
 *
 * Auth headers (cookies, Authorization, …) are bound to the repository's origin
 * and are NEVER sent to any other origin — not on a redirect, not on a
 * subresource. This is the cross-origin credential-stripping guarantee
 * (Review Focus #2). `hashAuth` also namespaces the cache/registry so two
 * targets (or two credential sets) never share cached bytes.
 */
import type { AuthTemplate } from "shared";

/** Headers that may be sent, and the single origin they may be sent to. */
export type AuthContext = {
  headers: Record<string, string>;
  origin: string;
};

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** True when two URLs (or origins) share scheme + host + port. */
export function sameOrigin(a: string, b: string): boolean {
  return originOf(a) === originOf(b);
}

/** Build an AuthContext from a template and the repository base URL. */
export function normalizeAuth(
  template: AuthTemplate | undefined,
  baseUrl: string,
): AuthContext {
  const headers: Record<string, string> = {};
  if (template?.headers) {
    for (const [name, value] of Object.entries(template.headers)) {
      headers[name.toLowerCase()] = value;
    }
  }
  return { headers, origin: originOf(baseUrl) };
}

/** Return the auth headers only if the target is same-origin; otherwise none. */
export function stripIfCrossOrigin(
  auth: AuthContext | undefined,
  targetUrl: string,
): Record<string, string> {
  if (!auth || Object.keys(auth.headers).length === 0) return {};
  return sameOrigin(auth.origin, targetUrl) ? { ...auth.headers } : {};
}

/** Stable non-cryptographic hash (FNV-1a) of an auth context, for namespacing. */
export function hashAuth(auth: AuthContext | undefined): string {
  const canonical = auth
    ? auth.origin +
      "\n" +
      Object.keys(auth.headers)
        .sort()
        .map((k) => `${k}:${auth.headers[k] ?? ""}`)
        .join("\n")
    : "";
  let h = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
