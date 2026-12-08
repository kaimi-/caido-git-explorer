/**
 * Test stub for the `caido:utils` virtual module, which only exists in the
 * Caido runtime. It lets backend modules that import `RequestSpec` load under
 * vitest. Code paths that actually send requests are exercised live in Caido
 * (and, from Phase 2, through the injected RawSend seam) — never here.
 */
export class RequestSpec {
  constructor(public readonly url: string) {}
  setHeader(_name: string, _value: string): void {}
  setMethod(_method: string): void {}
  setQuery(_query: string): void {}
}

export class RequestSpecRaw {
  constructor(public readonly url: string) {}
  setRaw(_raw: Uint8Array): void {}
}
