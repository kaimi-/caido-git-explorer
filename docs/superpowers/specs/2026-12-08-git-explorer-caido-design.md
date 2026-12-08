# Git Explorer for Caido — Design

**Status:** Draft for approval
**Date:** 2026-12-08
**Author:** (design by Claude, for the repo owner)

---

## 1. Intent and why

Security assessors regularly find web servers that expose a `.git/`
directory. Today the standard move is to run a dumper (e.g. `git-dumper`),
wait for it to download the whole repository, and only then open the
result in a normal editor. That is slow, noisy, all-or-nothing, and it
breaks on partially-accessible or oddly-served repositories.

**Git Explorer** is a Caido plugin that turns an exposed `.git/` into an
interactive, browsable repository *inside Caido*, fetching Git objects
**lazily, on demand**, as the assessor navigates. The experience should
feel like the VS Code explorer or the GitHub code tab, not like a batch
download tool.

The point of the plugin is **time-to-first-insight** during an authorized
assessment: connect to a URL, immediately see the working-tree structure,
and open individual files without committing to a full dump. A missing or
corrupt object must never block exploration of everything else.

## 2. Goals, non-goals, anti-goals

### Goals
- Point the plugin at `https://host/.git/` and start browsing in seconds.
- Reconstruct the **logical working tree** (directories + files), not the
  physical `.git/` layout, from real Git metadata.
- Fetch objects **on demand**: HEAD/refs on connect, a tree when a
  directory is expanded, a blob only when a file is opened.
- All remote HTTP goes through the **Caido backend** (no CORS, respects
  Caido scope/upstream proxy), is cached, deduplicated, concurrency-
  limited, timed out, retryable, and cancellable.
- Degrade gracefully: partial repos, missing HEAD, detached HEAD,
  index-only reconstruction, HTTP 403/404/429/500, bad compression,
  servers with and without directory listing and with/without Range.
- Rich file viewer (syntax highlight, line numbers, in-file search, copy,
  download, wrap toggle, raw/hex/JSON views) with correct binary handling.
- History where metadata allows: branch/tag/commit switching, commit log,
  commit metadata, per-file history, file-revision diff — all lazy.
- Raw metadata viewer, export (file / directory / cached / full), and
  native Caido integrations (context menu "open repo from request",
  Replay, request log, per-project state).
- Treat all remote data as **untrusted**; never execute it; defend against
  decompression bombs, oversized objects, reference cycles, path traversal,
  HTML/JS injection, and misleading responses.

### Non-goals
- Not a general Git client: no clone/fetch/push, no write operations to the
  remote, no commit creation.
- Not a smart-HTTP (git protocol v2) client. We target **dumb HTTP** static
  `.git/` exposure only.
- Not a vulnerability scanner or exploit tool. It reconstructs and displays.
- Not a replacement for `git-dumper` for unattended bulk mirroring (though
  export can reconstruct what has been browsed/cached).

### Anti-goals (these would make it a failure even if it "works")
- Silently downloading large amounts of data (hundreds of MB) during
  ordinary browsing. Bulk/whole-pack retrieval must be explicit, capped,
  and user-initiated or user-confirmed.
- Looking like an embedded foreign web app instead of a native Caido page.
- Rendering repository content in a way that could execute it (XSS via file
  preview, following it to RCE, etc.).
- A monolith that can't be reasoned about per layer.

## 3. Constraints (verified against the current Caido SDK)

These were verified from `@caido/doc-developer` and the official
`create-plugin` template before this design was written:

- **Backend runtime is QuickJS/LLRT**, not Node. ES2023, with a handful of
  re-implemented modules (`buffer`, `fs`/`fs/promises`, `net`, `os`,
  `path`, `crypto` *(partial)*, `sqlite` *(async)*, `child_process`).
  Arbitrary npm packages that assume Node are **not** safe to assume here.
- **Outbound HTTP from the backend works** via `sdk.requests.send(spec)`
  (`RequestSpec`/`RequestSpecRaw`) returning raw bytes
  (`res.response.getRaw().toBytes()`), status (`getCode()`), **response
  headers** (`getHeaders(): Record<string,string[]>` / `getHeader(name)`)
  and body length; it respects Caido's upstream proxy/scope. `import { fetch
  } from "caido:http"` is also available. This is how **all** remote fetching
  is done. The transport is a transparent relay, so **HTTP Range works** by
  setting a `Range` header and reading `206` + `Content-Range` + the partial
  body — no special SDK support needed (we probe + fall back per server).
- **Frontend is Vue 3 + PrimeVue 4 (unstyled, `@caido/primevue` `Classic`
  preset) + Tailwind v4 + `@caido/tokens`.** Native look/dark mode/fonts
  come from the preset + tokens; use `surface-*` utilities and `fas fa-*`
  icons only. `@codemirror/*` and `@lezer/*` are provided by Caido and must
  be externalized in the plugin's Vite build.
- **Frontend ↔ backend RPC** is typed: a `shared` package declares
  `API`/`Events`; backend does `sdk.api.register(name, fn)`; frontend calls
  `sdk.backend.name(...)` and gets back a `Result<T>` discriminated union
  (`{kind:"Ok",value} | {kind:"Error",error}`). Events: backend
  `sdk.api.send("evt", payload)`, frontend `sdk.backend.onEvent("evt", cb)`.
  **The RPC boundary is JSON-serialized — no native `Uint8Array`.** Raw bytes
  therefore cross as **base64 strings** (see §6). Frontend `sdk.storage` is
  likewise JSON-only, and there is **no documented frontend file-save/download
  API** (shapes export, §5.9).
- **Persistent storage:** `sdk.meta.db()` is a per-plugin **SQLite** handle
  (survives restarts, lives in the project DB); `sdk.meta.path()` is a
  writable plugin data dir. Frontend `sdk.storage` persists UI prefs.
- **Integrations:** frontend `sdk.commands.register` + `sdk.menu.registerItem({
  type: "RequestRow" | "Request" | ... })` + `sdk.commandPalette.register`
  for context-menu actions; `sdk.replay.createSession(source)` to push to
  Replay; `sdk.navigation.addPage` + `sdk.sidebar.registerItem` for the page.
- **Packaging:** `pnpm build` → `dist/plugin_package.zip`; install via
  Settings → Plugins → Install from file. `pnpm watch` + the Devtools plugin
  for hot reload.

### Reference projects (studied; licenses)
- **arthaud/git-dumper** — MIT. Reuse the *algorithm*: HEAD liveness probe,
  bootstrap probe lists for no-listing servers, recursive ref discovery,
  pack discovery via `objects/info/packs`, object graph walk, index-based
  path fallback, and its defenses. Reimplemented in TS.
- **isomorphic-git** — MIT. Reused as the Git engine (see §5).
- **namazso/browsegit** — **UNLICENSED (all rights reserved).** Read for
  ideas only; its virtual-fs-over-HTTP pattern is clean-room reimplemented,
  no code copied.
- **ChrisCZ2/RepoExplorer** — MIT. A Caido-plugin precedent; mined for UX
  and command/palette patterns, not for scaffolding or (broken) persistence.

## 4. Approaches considered

Two architectural forks were real. Both are recorded with the choice.

### Fork A — Where does the Git engine run?
1. **Engine in the frontend (browser) over a virtual FS; backend is
   transport + cache.** *(CHOSEN)* isomorphic-git is browser-proven;
   browsegit demonstrates exactly this pattern working. Per-object reads
   become frontend→backend RPC calls, but that is local IPC (fast), and the
   expensive part (the actual network fetch) is identical in every design.
2. **Engine in the backend (QuickJS).** Fewer RPC round-trips, cache
   co-located with fetching. *Rejected:* isomorphic-git's QuickJS
   compatibility is unverified and risky (Buffer, partial `crypto`), and
   the one concrete advantage (reaching the remote without CORS) is already
   satisfied because the backend does the fetching in *both* designs.
3. **Fully custom object layer, no isomorphic-git.** Maximum control, could
   run in backend, could add SHA-256. *Rejected:* reimplements exactly the
   "complex Git internals" the brief says to avoid; highest risk/cost.

**Chosen: #1.** The backend is a thin, cached HTTP transport exposing a
small RPC surface; the frontend holds isomorphic-git + a read-only virtual
filesystem + repository state + the custom pack reader.

### Fork B — How are packfiles handled? (the hard part)
isomorphic-git has **no byte-range pack support**: touching any object in a
pack makes it `readFile` the *entire* `.pack` and run a full SHA-1 verify
over it. A `git gc`'d exposed `.git/` is usually mostly packed.

1. **Whole-pack fallback only (A).** On first packed-object access,
   download the whole `.pack` (+`.idx`) behind a **configurable size cap +
   explicit user confirmation**, cache it, let isomorphic-git read from it.
   Lowest risk, pure reuse; packed repos are not lazy.
2. **Ranged pack reader layered on the fallback (B-on-A).** *(CHOSEN)*
   Ship A as the correctness baseline, then add a custom `.idx`-driven
   reader: prefetch the small `.idx`, HTTP-**Range**-fetch only the needed
   object's bytes from the `.pack`, inflate and resolve deltas
   (ofs/ref-delta) ourselves, and present packed objects to isomorphic-git
   **as synthetic loose objects** (so isomorphic-git's own whole-pack path
   is never taken — `readdir('objects/pack')` returns `[]` while the ranged
   reader is active). **Auto-fall back to A** when the server ignores
   `Range`, when a delta base can't be resolved, or on any reader error.
3. **Fully custom pack layer always.** Rejected as unnecessary once B-on-A
   gives true laziness where possible and correctness everywhere.

**Chosen: #2 (B built on A).** This directly satisfies "evaluate HTTP Range
requests… provide a controlled fallback," keeps bulk downloads explicit and
capped, and degrades gracefully. Fixtures cover all three server shapes:
loose-only, packed+Range, packed-no-Range.

### Known accepted limitation
**SHA-256 repositories are unsupported in v1** (isomorphic-git is SHA-1
only). Detect `extensions.objectformat = sha256` in `config` and surface a
clear "unsupported" status rather than failing obscurely. A future custom
object layer could add it.

## 5. Architecture

Nine layers, mapped to the brief's required separation. **Backend** =
`packages/backend`; **Frontend** = `packages/frontend`; shared types in
`packages/shared`.

```
            ┌──────────────────────────── FRONTEND (Vue 3) ───────────────────────────┐
            │  UI components (toolbar, tree, viewer, history, metadata, log, export)   │
            │                               │                                          │
            │                      Repository state store (Pinia/composable)           │
            │                               │                                          │
            │   Git engine:  isomorphic-git  ──uses──▶  Virtual FS (read-only)         │
            │                     │                         │                          │
            │              Custom pack reader ◀──falls back──┘ (Range slices / whole)  │
            │                               │                                          │
            └───────────────────────────────│ RPC (Result<T>) + events ───────────────┘
                                             │
            ┌───────────────────────────────│ BACKEND (QuickJS) ──────────────────────┐
            │   RPC API  ──▶  HTTP transport (sdk.requests.send)  ──▶  Object cache     │
            │                 (dedup, concurrency, timeout, retry,     (SQLite, size-   │
            │                  cancel, redirect/HTML guards)            capped, per-repo)│
            └──────────────────────────────────────────────────────────────────────────┘
                                             │ HTTP(S) via Caido proxy/scope
                                             ▼
                                   remote exposed .git/
```

### 5.1 HTTP transport (backend)
- `sdk.requests.send(RequestSpec)` for every fetch; parse status, headers
  (`Content-Type`, `Accept-Ranges`, `Content-Length`, `Location`), and raw
  body bytes.
- **Guards:** do not follow redirects automatically; a cross-origin or
  HTML-bodied redirect is reported as "not an object." Reject bodies whose
  `Content-Type` is `text/html` when a Git object was expected (error-page /
  SPA catch-all defense). Enforce a per-response max size.
- **Range:** support `Range: bytes=a-b`; on connect, probe whether the
  server honors Range on a pack (status 206 + correct slice) and record it.
- **Reliability:** configurable concurrency (semaphore), per-request timeout,
  bounded retries with backoff (not on 403/404), and **cancellation** (abort
  pending fetches when the user disconnects / navigates away / clears).
- Returns fetch metadata (status, byteLength, cacheHit, durationMs,
  fromRange) so the frontend can build the request log.

### 5.2 Object cache (backend)
- **Metadata in SQLite (`sdk.meta.db()`), bytes on the filesystem.** The DB
  holds one row per cached artifact — `(repoId, path/oid, type, byteLength,
  lastUsed, fileRef)` — keyed by **(repoId, path)** for raw fetched `.git/`
  bytes and by **(repoId, oid)** for decoded objects when useful. The actual
  bytes live as files under `sdk.meta.path()` (via `llrt/fs`), so a
  whole-pack or large blob never bloats the shared per-project DB (an
  anti-goal). Small artifacts may be inlined as BLOBs; large ones (over a
  configurable threshold) are always files. Git objects are content-
  addressed, so cached entries never go stale.
- **Repo identity** = normalized base URL (scheme+host+port+path to `.git/`).
- Configurable **max cache size** per repo and overall; LRU eviction.
  Per-repo clear and global clear. Cache survives Caido restarts (persisted)
  and is scoped to the current project (the plugin DB lives in the project).
- **Request dedup:** concurrent requests for the same (repoId, path) share a
  single in-flight fetch.

### 5.3 Virtual filesystem (frontend, read-only)
Implements the isomorphic-git `fs.promises` surface
(`readFile`, `readdir`, `stat`, `lstat`; `writeFile`/`mkdir`/`rmdir`/`unlink`
stubbed to throw; `readlink`/`symlink` optional). Maps `.git/` paths to
backend fetches (clean-room reimplementation of browsegit's pattern):

- `readFile('<gitpath>')` → `backend.fetchGitPath(repoId, gitpath, {range?})`.
  **HTTP 404 (or "not an object") → throw an error with `.code = 'ENOENT'`.**
  This is load-bearing: isomorphic-git probes many non-existent ref paths
  and relies on ENOENT to fall through (loose→packed-refs, loose→pack).
- `readdir('objects/pack')` → synthesized from `objects/info/packs` (or `[]`
  while the ranged pack reader is active).
- `readdir('refs/...')` → synthesized from `info/refs` / `packed-refs` when
  present; otherwise from the **bootstrap probe list** (§5.6).
- `stat`/`lstat` → synthetic entries (type file/dir, size from the fetch).
- A frontend **in-memory layer** plus isomorphic-git's own `cache` object
  avoid re-RPC within a session; cold reads hit the backend cache then the
  network.

### 5.4 Git object retrieval + parsing (frontend)
- Loose objects, refs, HEAD, `packed-refs`, `config`, `index`, `info/refs`,
  `logs/HEAD`, annotated tags, symbolic/detached HEAD: all handled by
  **isomorphic-git** reading through the virtual FS (`resolveRef`,
  `expandRef`, `listBranches`, `listTags`, `readCommit`, `readTree`,
  `readBlob`, `readTag`, `readObject`, `log`, `listFiles`). isomorphic-git
  brings its own inflate (`pako` + native `DecompressionStream`) and SHA-1
  (WebCrypto, falling back to bundled `sha.js`).
- Needs a **`Buffer` polyfill** in the Vite build (e.g.
  `vite-plugin-node-polyfills` or a `buffer` alias). Import only
  `isomorphic-git` core, never `isomorphic-git/http/node`.

### 5.5 Packfile processing (frontend custom reader)
- Parse `.idx` v2 (fanout + oid→offset). Prefer range-fetching the `.idx`
  tables; small enough to fetch whole if Range is unavailable.
- For a wanted oid in a pack: Range-fetch the object header + data at its
  offset, inflate, and resolve `OFS_DELTA`/`REF_DELTA` chains (bases fetched
  the same way, loose, or from another pack). Guard chain depth and total
  size.
- Present the result to isomorphic-git as a **synthetic loose object**
  (re-wrap `"<type> <size>\0" + content`, deflate) so all higher-level
  isomorphic-git logic works unchanged.
- **Fallback to whole-pack (A):** if Range is unsupported, a base is
  unresolvable, or anything fails, expose `objects/pack` to isomorphic-git
  and let it download the whole `.pack` — gated by size cap + confirmation.

### 5.6 Bootstrap + fallbacks (frontend)
- **Connect sequence:** probe `GET .git/HEAD`; accept only if the body looks
  like a real HEAD (`ref: refs/...` or 40-hex). Then fetch `config`,
  `packed-refs`, `info/refs`, `objects/info/packs`, `logs/HEAD` as available.
- **No directory listing / no `update-server-info`:** fall back to
  git-dumper's hardcoded probe list for common files and for refs of the
  default branches (`main`/`master`/`staging`/`production`/`development` and
  their `logs/`, `remotes/origin/` variants), plus recursive ref discovery
  by regex-scanning fetched ref-ish files.
- **Index fallback:** when HEAD/commit tree can't be resolved, reconstruct
  the file list and blob oids from `.git/index`
  (path + oid per entry). The UI clearly marks these as
  **"from index"** vs **"from commit `<short-oid>`"**.
- **Missing objects never abort:** a failed object → that node is marked
  *unavailable*; the rest of the tree stays explorable.

### 5.7 Repository state (frontend)
A store (Pinia or a composable) holds: connection + repo identity, current
ref/commit (incl. detached HEAD), resolved refs (branches/tags), the lazily-
built tree model (per path: name, type, oid, child-load state, availability
= available/unavailable/cached/not-retrieved), the open file + viewer state,
history/diff state, the request log, and config (concurrency, timeouts,
retries, cache + pack size caps, Range on/off). Persisted bits: recent repos
and UI prefs via `sdk.storage`; cache in the backend DB.

### 5.8 Caido integration
- Sidebar page `Git Explorer` (`sdk.navigation.addPage` +
  `sdk.sidebar.registerItem`, `fas fa-code-branch`).
- Context-menu command on **RequestRow** / **Request**: "Open repo from this
  request" — derives the `.git/` base from the selected request's URL and
  connects, reusing its scheme/host/port (and, where the SDK allows, its
  headers/cookies/auth).
- **Replay:** "Send this object request to Replay" via
  `sdk.replay.createSession(...)` for any logged Git-object fetch.
- **Scope/proxy:** honored automatically because fetches go through
  `sdk.requests.send`.
- **Request log** panel: URL, status, size, object id, object type, cache
  hit/miss, and errors — assembled in the frontend from each
  `fetchGitPath` result plus the call's semantic context.
- **Project state:** cache + repo list live in the per-project plugin DB.

### 5.9 Frontend UI
- **Toolbar:** editable base URL; Connect/Disconnect; branch/tag/commit
  selector; current HEAD ref + short commit; connection status; Refresh;
  Clear cache.
- **Left panel (resizable, `Splitter`):** lazy, expand/collapse tree; `fas`
  file-type icons; path search/filter; availability badges (available /
  unavailable / cached / not-yet-retrieved); context menus (open, copy path,
  copy oid, download, export dir, send object request to Replay, view raw
  object). Represents the **logical working tree**, not `.git/` internals.
- **Right panel (viewer):** CodeMirror 6 (Caido-provided `@codemirror/*`)
  with syntax highlighting (curated language set; plain text + line numbers
  fallback), line numbers, in-file search, copy, download decoded file,
  word-wrap toggle, **raw / hex / JSON** views, and a header showing path,
  object id, size, retrieval status. **Binary files are detected and shown
  as hex / "download" — never force-decoded as UTF-8.** Content is rendered
  as text, never as HTML (no `innerHTML`); any markdown preview is
  sanitized. Clear error messages for missing/corrupt objects.
- **History view:** branch/tag/commit switch; lazy commit log; commit
  metadata + message; per-file history; two-revision diff with highlighting.
  No eager full-graph traversal.
- **Metadata view:** raw `HEAD`, `config`, `index`, `packed-refs`,
  `description`, `info/refs`, `logs/HEAD`, refs — decoded/structured and raw.
- **Export:** single decoded file; a directory; the cached contents; or a
  reconstruct-and-export of the repo/selected revision. Explicit, user-
  initiated, size-capped, with sanitized paths (no traversal, safe file
  names). **Dual delivery** (no frontend file-save API is documented): first
  attempt a browser Blob download (in-browser ZIP, e.g. `fflate`); if the
  webview blocks it, fall back to `exportToDataDir` — the backend writes the
  ZIP under `sdk.meta.path()` and the UI reports the path. The owner's live
  test decides which is the default.
- Responsiveness: all network work is async with visible pending/cancel
  states; the UI never blocks.

## 6. RPC surface (shared contract, indicative)

```
connectRepo(baseUrl, auth?)       -> { repoId, headRef, headOid, rangeSupported, objectFormat }
fetchGitPath(repoId, path, opts?) -> { b64|null, status, byteLength, cacheHit, fromRange }
disconnectRepo(repoId)            -> void            // cancels pending fetches
cacheStats(repoId)                -> { count, bytes, maxBytes }
clearCache(repoId?)               -> void
exportToDataDir(repoId, sel)      -> { path }        // backend fallback when browser download is unavailable
getConfig() / setConfig(cfg)      -> Config          // concurrency, timeouts, caps, Range
```
- **Bytes cross as base64.** `fetchGitPath` returns `b64` (base64 of the raw
  path bytes) because the RPC channel is JSON; the VFS decodes to
  `Uint8Array`. `opts` carries `{ range?: [start,end] }`.
- **Auth forwarding.** `auth?` on `connectRepo` is an optional request
  template — `{ headers?: Record<string,string>, fromRequestId?: string }` —
  reused on every `fetchGitPath`. The **repoId / cache key hashes the
  normalized auth context** alongside the base URL, so authenticated and
  anonymous views of the same URL never collide or leak across each other.
- Events: `fetch:log` (per fetch, for the request log), `fetch:progress`
  (whole-pack downloads). All calls return `Result<T>`; no thrown exceptions
  cross the boundary except the deliberate `ENOENT` the VFS maps from 404.

## 7. Reliability & security (cross-cutting)

- All remote bytes are **untrusted input**. Never executed. The `.git/config`
  is parsed/displayed, never applied; no shelling out to `git`.
- **Decompression-bomb / size guards:** cap inflate output per object and
  total; cap per-response bytes; cap whole-pack size (configurable, with
  confirmation).
- **Cycle/recursion guards:** BFS/traversal uses a `seen` oid set; delta
  chains and tree recursion are depth- and size-bounded.
- **Path traversal on export:** reject absolute paths and `..`; normalize and
  confine every output path under the chosen export root; sanitize file names.
- **Injection:** file content is text in CodeMirror, never HTML; markdown
  preview (if any) is sanitized; no `eval`/dynamic import of repo content.
- **Transport:** no auto-redirect following; reject cross-origin redirects
  and HTML-as-object; explicit handling + user-visible messages for 403, 404,
  429 (backoff), 500, connection failure, and invalid compression streams.

## 8. Suggested build order (phases — refined in the plan)

0. Scaffold (`frontend-vue` template), skeleton page + one RPC round-trip;
   install in Caido, confirm native look. **(first live checkpoint)**
1. Backend transport + cache (fetchGitPath, SQLite, dedup/concurrency/
   timeout/retry/cancel, Range probe, guards, fetch metadata).
2. Virtual FS + isomorphic-git **loose** browsing: connect, HEAD/refs, lazy
   tree, blob view. **(core "it works" milestone)**
3. Packfiles: whole-pack fallback (A), then ranged reader (B) + auto-fallback.
4. Robustness: index reconstruction, bootstrap probe lists, missing/detached
   HEAD, graceful HTTP degradation, security hardening.
5. Viewer richness: highlight, line numbers, in-file search, copy, download,
   wrap, raw/hex/JSON, binary handling.
6. History: branch/tag/commit switch, log, metadata, file history, diff.
7. Metadata viewer (decoded + raw).
8. Export (file / dir / cached / full), sanitized + capped.
9. Integrations: context menu "open from request", Replay, request-log panel.
10. Tests + fixtures (all §10 cases below) + docs (README, ARCHITECTURE,
    licenses, known limitations).

## 9. Testing strategy

- **Unit** (headless, Vitest): VFS path→URL mapping + ENOENT; `.idx`/pack/
  delta parsing; index parsing + path reconstruction; cache eviction/dedup;
  transport guards (HTML-as-object, redirect, size cap); security guards
  (bomb cap, traversal, cycle).
- **Integration against local fixture servers:** a controlled HTTP server
  serving real fixture `.git/` dirs in these shapes — loose-only; packed;
  no directory listing; partial (some 404s); missing HEAD; detached HEAD;
  index-only; multiple branches/tags; binary files; large files; non-ASCII
  filenames; corrupted objects; **Range-supporting and non-Range** servers;
  and an interrupted/aborting server. Fixtures generated by a script that
  builds throwaway real repos with `git`.
- **Key behavioral assertions:** expanding a directory fetches only that
  tree; opening a file fetches only that blob (+ delta bases); **no
  unnecessary object downloads**; a missing object leaves the rest browsable.
- The git-engine/transport/cache layers are fully testable headless; the
  **live Caido UI is driven by the owner** (per decision), who installs the
  built package and exercises the page; UI polish iterates on that feedback.

## 10. What's left to the builder

- Exact frontend state tool (Pinia vs composable) — builder's call; prefer
  the template's existing convention.
- Exact syntax-highlighting language set and the hex/JSON view widgets —
  pragmatic defaults; plain-text fallback for unknown types.
- SQLite schema specifics and eviction tuning.
- Precise bootstrap probe list contents (port from git-dumper) and retry/
  backoff constants — sensible defaults, surfaced in config.
- ZIP library choice for export (`fflate` suggested).
- Whether decoded-object caching (vs only raw-path caching) is worth it —
  measure; raw-path cache is the baseline.

## 11. Deliverables (from the brief)

Working plugin source; buildable/installable `plugin_package.zip`; build +
install instructions; README (usage); this/one architecture doc; automated
tests + fixtures; known limitations (incl. SHA-256, whole-pack on no-Range
servers); third-party dependency + license inventory.

## 12. Builder-check resolutions (2026-12-08)

A fresh engineer read this doc cold and raised six load-bearing questions.
Resolutions (SDK facts were verified against `@caido/doc-developer`; the rest
are my calls — flagged for the owner to check):

1. **Response headers + Range (verified).** `Response.getHeaders()/getHeader()
   /getCode()` exist, and the relay passes Range through → `206`/`Content-
   Range`. Fork B (ranged pack reader) is viable; guards use real headers. (§3, §5.1)
2. **Binary over RPC (verified).** The RPC channel is JSON only → bytes cross
   as **base64**; the VFS decodes. Tolerable over local IPC; engine stays in
   the frontend. (§3, §6)
3. **Auth forwarding (my call — INCLUDED).** `connectRepo` takes an optional
   request template (headers / `fromRequestId`); it is reused per fetch and
   hashed into the repoId/cache key. Authenticated `.git/` targets stay in
   scope. (§5.8, §6)
4. **Export delivery (my call).** No documented frontend file-save API →
   **dual delivery**: browser Blob download first, backend write to
   `sdk.meta.path()` (`exportToDataDir`) as the always-works fallback. (§5.9, §6)
5. **Large-artifact cache location (my call).** Bytes stored as **files** under
   `sdk.meta.path()`; SQLite holds only metadata, so the per-project DB stays
   small. (§5.2)
6. **Owner-review cadence (my call / process).** Headless layers (phases 0–4,
   transport/engine/cache/robustness + their tests) are **CI-gated** — green
   tests close them. UI-heavy phases (5–9) are built to a self-review
   checklist, declared **"ready for your review,"** and closed by the owner's
   live check in Caido, with polish iterating on that feedback. Phase 0 and
   the phase-2 "it works" milestone are the first two live checkpoints.
