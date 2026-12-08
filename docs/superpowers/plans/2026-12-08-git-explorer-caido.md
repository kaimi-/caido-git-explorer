# Git Explorer for Caido — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Caido sidebar plugin that interactively browses an exposed remote `.git/` directory by lazily fetching, decompressing and decoding Git objects on demand.

**Architecture:** The Git engine (isomorphic-git) runs in the **frontend** over a read-only virtual filesystem; the **backend** is a thin cached HTTP transport using `sdk.requests.send`. Two dependency-injection seams make the whole stack testable headless: a `RawSend` seam in the backend transport and a `GitFetcher` seam in the frontend git engine. Loose objects browse fully lazily; packed objects are served by a custom `.idx`-driven HTTP-Range reader that presents them to isomorphic-git as synthetic loose objects, with automatic fallback to a size-capped, user-confirmed whole-pack download.

**Tech Stack:** TypeScript (strict); Vue 3.5 + PrimeVue 4 (unstyled, `@caido/primevue` `Classic`) + Tailwind v4 + `@caido/tokens`; isomorphic-git; CodeMirror 6 (Caido-provided); Vitest; pnpm monorepo via `@caido-community/dev` (`caido-dev`); backend QuickJS/LLRT.

**Spec:** `docs/superpowers/specs/2026-12-08-git-explorer-caido-design.md` — read it alongside this plan; the plan argues from it.

## Global Constraints

Every task's requirements implicitly include this section. Values are copied from the spec.

- **Backend runtime is QuickJS/LLRT** (ES2023, only `buffer`/`fs`/`net`/`os`/`path`/`crypto`(partial)/`sqlite`(async)/`child_process`). No Node-only dependency may be imported in `packages/backend`. isomorphic-git runs **only in the frontend**.
- **Frontend stack is fixed:** Vue 3.5.x, PrimeVue 4 **unstyled** with `@caido/primevue` `Classic` preset, Tailwind v4 via `@tailwindcss/vite`, `@caido/tokens`. Use `surface-*` token utilities only; icons are `fas fa-*` only. `@codemirror/*` and `@lezer/*` are **externalized** in the Vite build. A **`Buffer` polyfill** is configured in the frontend Vite build. Import only `isomorphic-git` core — never `isomorphic-git/http/node`.
- **RPC boundary is JSON-serialized.** Raw bytes cross as **base64 strings**; never as `Uint8Array` over RPC. No thrown exception crosses the boundary except the deliberate `ENOENT` the VFS maps from a 404.
- **SHA-1 only.** On connect, read `config`; if `extensions.objectformat = sha256`, surface a clear "SHA-256 repositories are not supported" status and stop — never crash or silently misbehave.
- **All remote data is untrusted.** Never execute it. Never render repository content as HTML (no `innerHTML`); markdown preview, if any, is sanitized.
- **No cross-origin credential forwarding.** Auth/headers supplied for a repo are sent only to the repo's own origin; a redirect to another origin drops them and the response is treated as not-an-object. The **repoId / cache key = hash(normalized base URL + normalized auth context)**, so authenticated and anonymous views never collide or leak.
- **Resource limits enforced before and during decompression:** per-object inflate-output cap, per-response byte cap, whole-pack size cap (confirmed), delta-chain depth cap, total cache size cap — all configurable with defaults.
- **No speculative network activity.** Fetches follow explicit user interaction. No automatic blob retrieval, no recursive enumeration of unopened directories, no eager history traversal, no background prefetch.
- **TDD, frequent commits, strict TypeScript.** Each task ends green and committed. Commit messages end with the trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **Plugin id** matches `^[a-z][a-z0-9]+(?:[_-][a-z0-9]+)*$` (use `git-explorer`); version is semver.
- **Licenses:** git-dumper (MIT) and RepoExplorer (MIT) algorithm/UX reused by clean-room reimplementation; isomorphic-git (MIT) is a dependency; **browsegit is UNLICENSED** — ideas only, no code copied. A `THIRD-PARTY-LICENSES.md` inventory is a deliverable.

## Review Focus

Input classes the spec implies but that no single feature task centers on; each is pinned to a test in the owning task.

1. **Decompression bomb** — a loose or packed object whose declared/inflated size is enormous must abort *before* allocating and *during* inflate (incremental output cap), raising a resource-limit error, never OOM. → test in **Task 7.1** (frontend inflate guard) and **Task 2.4** (backend response-size cap).
2. **Cross-origin redirect carrying credentials** — a `.git/` fetch that 302s to a different origin while auth headers are set must not forward the credentials and must treat the response as not-an-object. → test in **Task 2.3**.
3. **Packfile set/content changes between requests** — if a pack's `.idx`/`.pack` changes mid-session (server re-gc), the ranged reader must detect the mismatch (pack checksum/id) and re-resolve or fall back, never splice stale bytes. → test in **Task 6.4**.
4. **Delta base missing, cross-pack, or cyclic** — a `REF_DELTA`/`OFS_DELTA` whose base is in another pack, loose, or absent, and cyclic chains, must resolve across sources, be depth-bounded, and on a missing base mark the object *unavailable* without hanging. → test in **Task 6.3**.
5. **No directory listing and no `info/refs`/`objects/info/packs`** — the plugin must still bootstrap refs from the probe list and reconstruct paths from the index, staying useful on partial data. → test in **Task 8.2** and **Task 8.3**.

---

## File Structure

```
repo-explorer-caido/
├─ caido.config.ts                 # plugin def; frontend vite: vue + tailwind + Buffer polyfill; externalize @codemirror/*,@lezer/*
├─ package.json, pnpm-workspace.yaml, tsconfig.json, eslint.config.mjs, vitest.config.ts, mise.toml
├─ README.md                       # usage + build/install (Task 11.1)
├─ docs/ARCHITECTURE.md            # (Task 11.1), KNOWN-LIMITATIONS.md, THIRD-PARTY-LICENSES.md
├─ test/
│  ├─ fixtures/generate.ts         # builds real .git dirs in every shape with `git`
│  ├─ fixtures/server.ts           # local HTTP server: Range/no-listing/auth/corruption toggles + request log
│  └─ fixtures/fakeSend.ts         # RawSend fake over the fixture server (backend transport tests)
├─ packages/
│  ├─ shared/src/{result.ts,api.ts,events.ts,types.ts,index.ts}   # Result<T>, RPC contract, shared domain types
│  ├─ backend/src/
│  │  ├─ index.ts                  # init: register API, wire events
│  │  ├─ api.ts                    # RPC impls
│  │  ├─ transport.ts              # RawSend seam; send + guards + redirect + range + retry + timeout
│  │  ├─ repos.ts                  # repo registry, repoId, dedup, concurrency, cancellation
│  │  ├─ cache.ts                  # sqlite metadata + file-backed bytes, LRU, size caps
│  │  ├─ auth.ts                   # auth-context normalize/hash, cross-origin stripping
│  │  └─ util/{bytes.ts,url.ts,limits.ts}
│  └─ frontend/src/
│     ├─ index.ts                  # bootstrap, page, sidebar, commands/menu/replay
│     ├─ plugins/sdk.ts            # provide/inject FrontendSDK
│     ├─ git/{fetcher.ts,httpFs.ts,objectSource.ts,packReader.ts,engine.ts,bytes.ts,limits.ts}
│     ├─ state/repo.ts             # store
│     ├─ components/{Diagnostics,Toolbar,Tree,TreeNode,Viewer,HexView,JsonView,History,DiffView,Metadata,RequestLog,ExportDialog}.vue
│     └─ views/App.vue
```

The git engine is transport-agnostic via an injected **`GitFetcher`**; the backend transport is injectable via **`RawSend`**. These two seams are defined in Task 1.2 and Task 2.1 and are the reason Phases 2–9 are testable headless.

---

## Phase 0 — Scaffold + test harness (headless foundation)

### Task 0.1: Scaffold the plugin and produce an installable package

**Files:** Create the whole scaffold via the official template; then `caido.config.ts`, root `package.json` scripts, `tsconfig.json`, `packages/{shared,frontend,backend}` skeletons, a skeleton `views/App.vue` + sidebar page.

**Interfaces:**
- Produces: `pnpm build` → `dist/plugin_package.zip`; a sidebar item **"Git Explorer"** opening a page at `/git-explorer`.

- [ ] **Step 1:** `git init`; create branch `feat/git-explorer`. Run `pnpm create @caido-community/plugin` into the dir (choose `frontend-vue`), id `git-explorer`. Keep the `packages/{shared,frontend,backend}` layout.
- [ ] **Step 2:** Configure `caido.config.ts` frontend `vite`: `plugins:[vue(), tailwindcss()]`, add a `Buffer` polyfill (alias `buffer` + `vite-plugin-node-polyfills` or equivalent), `build.rollupOptions.external` includes `@caido/frontend-sdk`, `vue`, all `@codemirror/*`, `@lezer/*`. Set author metadata.
- [ ] **Step 3:** Wire `frontend/src/index.ts`: PrimeVue `Classic` unstyled, mount root `div#plugin--git-explorer`, `sdk.navigation.addPage("/git-explorer",{body})`, `sdk.sidebar.registerItem("Git Explorer","/git-explorer",{icon:"fas fa-code-branch"})`. `App.vue` shows a placeholder.
- [ ] **Step 4:** Run `pnpm typecheck` and `pnpm build`; confirm `dist/plugin_package.zip` exists.
- [ ] **Step 5:** Commit: `chore: scaffold git-explorer plugin`.

### Task 0.2: Vitest + CI wiring

**Files:** Create `vitest.config.ts`; add `test` script; one trivial spec.

- [ ] **Step 1:** Add `vitest.config.ts` (node environment, include `test/**` and `packages/**/*.test.ts`).
- [ ] **Step 2:** Write `test/sanity.test.ts` asserting `1+1===2`. Run `pnpm test` → PASS.
- [ ] **Step 3:** Add a `validate` script running `pnpm typecheck && pnpm test`. Commit: `chore: add vitest harness`.

### Task 0.3: Fixture generator — real `.git/` dirs in every shape

**Files:** Create `test/fixtures/generate.ts`.

**Interfaces:**
- Produces: `generateFixtures(root: string): Promise<void>` building, under `root/<name>/.git`, these fixtures using real `git`: `loose` (loose-only, 2 commits, nested dirs, a binary file, a non-ASCII filename, one large file), `packed` (same then `git gc`), `packed-multi` (two packfiles + a cross-pack delta), `mixed` (packed + extra loose commit), `no-head` (HEAD removed), `detached` (HEAD = raw oid), `branches-tags` (multiple branches + an annotated tag), `index-only` (index present, commit objects deleted), `corrupt` (one loose object truncated), `sha256` (`git init --object-format=sha256`). Each is a plain directory tree (served statically later). Also runs `git update-server-info` on half of them and omits it on the other half.

- [ ] **Step 1:** Write `test/fixtures/generate.test.ts`: after `generateFixtures(tmp)`, assert `loose/.git/HEAD` exists and starts with `ref:`, `packed/.git/objects/pack` contains a `*.pack`, `index-only/.git/index` exists while `index-only/.git/objects` has no commit objects, `sha256/.git/config` contains `objectformat = sha256`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement `generateFixtures` shelling out to `git` (uses `child_process` in the test env, not the plugin). Determinism: fixed author/date env, fixed file contents.
- [ ] **Step 4:** Run → PASS. Commit: `test: fixture generator for all repo shapes`.

### Task 0.4: Fixture HTTP server with a request log

**Files:** Create `test/fixtures/server.ts`.

**Interfaces:**
- Produces:
  ```ts
  type ServerOpts = { root: string; directoryListing?: boolean; range?: boolean; auth?: { header: string; value: string }; corrupt?: (path:string)=>boolean; redirectCrossOrigin?: string };
  type FixtureServer = { url: string; otherOriginUrl?: string; requests: () => {method:string;path:string;range?:string;status:number}[]; reset: () => void; stop: () => Promise<void> };
  startServer(opts: ServerOpts): Promise<FixtureServer>;
  ```
  Serves `root` statically; honors `Range` only when `range` (else ignores it / 200); returns directory HTML only when `directoryListing`; 401 without the configured `auth` header; can 302 a configured path to `otherOriginUrl` (a second listening origin) to exercise cross-origin; **records every request** (path, method, Range header, status) for lazy-loading assertions.

- [ ] **Step 1:** Write `test/fixtures/server.test.ts`: start on `loose`; `GET /.git/HEAD` → 200 body `ref:`; with `range:false`, a `Range` request still returns 200 full body; with `auth`, no header → 401, with header → 200; `requests()` after one GET has one entry; `reset()` clears it.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with Node `http`. Two `http.Server`s when `redirectCrossOrigin`/`otherOriginUrl` needed.
- [ ] **Step 4:** Run → PASS. Commit: `test: fixture HTTP server with request log`.

---

## Phase 1 — Runtime-validation prototype (LIVE CAIDO CHECKPOINT #1)

> Proves, inside the real Caido runtime, that isomorphic-git + virtual FS + RPC + base64 binary transfer + decompression + a minimal Range pack read all work together — *before* building the full UI. If any assumption fails here, investigate alternatives (do not drop functionality silently).

### Task 1.1: Shared `Result<T>` and RPC contract skeleton

**Files:** `packages/shared/src/{result.ts,api.ts,events.ts,types.ts,index.ts}`.

**Interfaces:**
- Produces: `type Result<T> = {kind:"Ok";value:T}|{kind:"Error";error:string}`; `ok`, `err`. `type API` initially `{ echoBytes:(b64:string)=>Result<string>; probeHead:(baseUrl:string,auth?:AuthTemplate)=>Result<HeadProbe> }`. `type AuthTemplate = { headers?: Record<string,string>; fromRequestId?: string }`. `type HeadProbe = { status:number; headers:Record<string,string[]>; b64:string|null }`. `type Events` empty for now.

- [ ] **Step 1:** Define the types + `ok`/`err`. Add a test `shared/src/result.test.ts` asserting `ok(1)` / `err("x")` shapes.
- [ ] **Step 2:** Run → PASS (pure). Commit: `feat(shared): Result and initial RPC contract`.

### Task 1.2: `GitFetcher` seam + base64 codec (frontend git/bytes)

**Files:** `packages/frontend/src/git/{fetcher.ts,bytes.ts}`.

**Interfaces:**
- Produces:
  ```ts
  type GitFetchResult = { bytes: Uint8Array|null; status:number; byteLength:number; cacheHit:boolean; fromRange:boolean };
  type GitFetcher = (path:string, range?:[number,number]) => Promise<GitFetchResult>;
  // bytes.ts
  b64ToBytes(b64:string): Uint8Array; bytesToB64(b:Uint8Array): string;
  // fetcher.ts — adapts a backend RPC into a GitFetcher
  rpcFetcher(call:(path:string,range?:[number,number])=>Promise<{b64:string|null;status:number;byteLength:number;cacheHit:boolean;fromRange:boolean}>): GitFetcher;
  ```

- [ ] **Step 1:** Write `bytes.test.ts`: round-trip random bytes through `bytesToB64`/`b64ToBytes`; empty array; a byte `0x85`.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS.
- [ ] **Step 3:** Write `fetcher.test.ts`: `rpcFetcher` decodes `b64` to bytes and passes through status/flags; `b64:null` → `bytes:null`.
- [ ] **Step 4:** Run → PASS. Commit: `feat(frontend): GitFetcher seam + base64 codec`.

### Task 1.3: Minimal virtual FS over a `GitFetcher`

**Files:** `packages/frontend/src/git/httpFs.ts`.

**Interfaces:**
- Produces: `createHttpFs(fetcher: GitFetcher, opts?: HttpFsOpts): PromiseFs` where `PromiseFs` has `promises.{readFile,readdir,stat,lstat,writeFile,mkdir,rmdir,unlink}`. `readFile` maps a repo-relative path (e.g. `objects/ab/cd…`) to `fetcher(path)`; **404/`bytes:null` → throw `Object.assign(new Error('ENOENT'),{code:'ENOENT'})`**; write ops throw `EROFS`. `readdir('objects/pack')` and `readdir('refs/...')` synthesized (full logic in Task 8.1; here minimal: `objects/pack` → `[]`). `stat`/`lstat` → `{type:'file'|'dir', size, mode:0o100644, mtimeMs:0, ...}`; a directory is inferred for known dir paths. `HttpFsOpts` includes `gitdir` prefix handling (engine passes `gitdir:'.git'`; fs maps `.git/x` → `x`).

- [ ] **Step 1:** Write `httpFs.test.ts` against a stub fetcher: `readFile('.git/HEAD')` returns bytes; a path the stub 404s throws with `code==='ENOENT'`; `writeFile` rejects with `EROFS`; `readdir('.git/objects/pack')` → `[]`.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS.
- [ ] **Step 3:** Commit: `feat(frontend): read-only virtual filesystem`.

### Task 1.4: Engine connect + loose read-through (headless, against fixture server)

**Files:** `packages/frontend/src/git/engine.ts`.

**Interfaces:**
- Produces:
  ```ts
  createEngine(fetcher: GitFetcher): {
    connect(): Promise<{headRef:string|null; headOid:string|null; objectFormat:'sha1'|'sha256'|'unknown'}>;
    resolveRef(ref:string): Promise<string>;
    readCommit(oid:string): Promise<CommitInfo>;
    readTree(oid:string, filepath?:string): Promise<TreeEntry[]>;
    readBlob(oid:string, filepath?:string): Promise<Uint8Array>;
  }
  ```
  Thin wrappers over isomorphic-git with `fs=createHttpFs(fetcher)`, `gitdir:'.git'`, a shared in-memory `cache`. `connect` reads HEAD + `config` (objectformat detection).

- [ ] **Step 1:** Write `engine.loose.test.ts`: start fixture server on `loose` with a direct `GitFetcher` hitting it; `connect()` returns a `headOid`; `readTree(headTreeOid)` lists the top-level entries (names from the fixture); `readBlob` of a known file equals the fixture's bytes (including the binary file byte-for-byte).
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS.
- [ ] **Step 3: lazy assertion** — reset server log, call `readTree(topOid)`, assert the recorded requests contain **only** the objects needed for that tree (its own object, not child trees, not blobs). Opening one blob fetches exactly that blob's object.
- [ ] **Step 4:** Run → PASS. Commit: `feat(frontend): isomorphic-git engine over virtual FS (loose)`.

### Task 1.5: Backend transport minimal + `echoBytes`/`probeHead` RPC

**Files:** `packages/backend/src/{index.ts,api.ts,transport.ts}`, `packages/backend/src/util/bytes.ts`.

**Interfaces:**
- Produces: backend `echoBytes(sdk,b64)` → `ok(b64)` (round-trips via `Uint8Array` internally to prove byte integrity); `probeHead(sdk,baseUrl,auth?)` builds a `RequestSpec` for `<base>/.git/HEAD`, applies `auth.headers`, `sdk.requests.send`, returns `{status, headers:getHeaders(), b64:bytesToB64(getRaw().toBytes())}`. `transport.ts` defines the `RawSend` seam (Task 2.1) — here just enough to send one request.

- [ ] **Step 1:** Backend unit test `api.echo.test.ts` (call `echoBytes` directly) round-trips base64 of bytes incl. `0x85`.
- [ ] **Step 2:** Implement; register both in `index.ts`. `pnpm build`.
- [ ] **Step 3:** Commit: `feat(backend): echoBytes + probeHead + transport stub`.

### Task 1.6: Diagnostics panel + first live-Caido validation

**Files:** `packages/frontend/src/components/Diagnostics.vue`; wire into `App.vue`; `packages/frontend/src/git/packReader.ts` (minimal single-object Range read — see Task 6.x for full).

**Interfaces:**
- Produces: a **Diagnostics** view with a URL field + "Run checks" that executes, in order, capability probes and shows pass/fail/detail for each: (1) RPC up (`echoBytes`), (2) binary round-trip integrity, (3) outbound HTTP + headers (`probeHead`), (4) loose end-to-end (connect→readTree→readBlob via the real backend `fetchGitPath` once it exists; for this task, a minimal `fetchGitPath` returning `{b64,…}` is added to the API), (5) decompression (inflate a known loose object), (6) **minimal Range pack read** (fetch one object from a packed fixture via a single Range request, inflate, verify its SHA-1).

- [ ] **Step 1:** Add `fetchGitPath` (minimal, uncached) to the RPC contract + backend: GET `<base>/.git/<path>` with optional `Range`, return `{b64,status,byteLength,cacheHit:false,fromRange}`. Frontend `rpcFetcher` wraps it.
- [ ] **Step 2:** Implement `packReader.readOneObjectViaRange(fetcher, packName, oid)` minimal: fetch `.idx` (whole), locate `oid` offset, Range-fetch a bounded window, inflate a **non-delta** object, verify SHA-1. (Full delta handling is Task 6.x.) Unit-test it headless against the `packed` fixture with `range:true`.
- [ ] **Step 3:** Build `Diagnostics.vue`; `pnpm build` → zip.
- [ ] **Step 4: LIVE CHECKPOINT #1 (owner).** Hand the owner: the `dist/plugin_package.zip`, instructions to run the fixture server locally (`pnpm fixtures:serve`), and to install the plugin, open Git Explorer → Diagnostics, point it at the local fixture URL, and run checks. **Expected: all six green.** Record results. If a check fails, investigate before proceeding.
- [ ] **Step 5:** Commit: `feat: runtime-validation diagnostics panel`.

---

## Phase 2 — Backend transport + cache (production)

### Task 2.1: `RawSend` seam + transport core

**Files:** `packages/backend/src/transport.ts`, `test/fixtures/fakeSend.ts`.

**Interfaces:**
- Produces:
  ```ts
  type RawResponse = { status:number; headers:Record<string,string[]>; bytes:Uint8Array; finalUrl:string };
  type RawSend = (req:{url:string; method:string; headers:Record<string,string>; rangeFollowRedirect:false}) => Promise<RawResponse>;
  createTransport(send: RawSend, cfg: TransportCfg): {
    fetchPath(baseUrl:string, path:string, o?:{range?:[number,number]; auth?:AuthContext}): Promise<FetchOutcome>;
  };
  type FetchOutcome = { bytes:Uint8Array|null; status:number; headers:Record<string,string[]>; byteLength:number; fromRange:boolean; notAnObject?:boolean };
  ```
  `fakeSend.ts` implements `RawSend` over the fixture server (Node http), surfacing status/headers/bytes and NOT auto-following redirects.

- [ ] **Step 1:** Write `transport.core.test.ts` (with `fakeSend` on `loose`): `fetchPath(base,'.git/HEAD')` → `status 200`, bytes start `ref:`; a missing path → `status 404`, `bytes:null`.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(backend): transport core + RawSend seam`.

### Task 2.2: Range probe + ranged fetch

- [ ] **Step 1:** `transport.range.test.ts`: on a `range:true` server, `fetchPath(...,{range:[0,9]})` → `fromRange:true`, `status 206`, 10 bytes; on a `range:false` server the same call → `fromRange:false`, `status 200`, full body (caller must tolerate). Add `probeRange(baseUrl)` returning whether a known pack honors a Range request (206).
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(backend): HTTP Range support + probe`.

### Task 2.3: Guards — HTML-as-object, redirect, cross-origin credential stripping

**Files:** `packages/backend/src/transport.ts`, `packages/backend/src/auth.ts`.

- [ ] **Step 1:** `transport.guards.test.ts`: (a) a response with `Content-Type: text/html` where an object was expected → `notAnObject:true`, `bytes:null`. (b) a 302 → not auto-followed; a same-origin `Location` is re-requested once, a cross-origin `Location` is **not** followed and yields `notAnObject:true`. (c) **[Review Focus #2]** with `auth.headers` set, a cross-origin redirect carries **no** auth header on any subsequent request (assert via the other-origin server's recorded request headers), and the outcome is `notAnObject:true`.
- [ ] **Step 2:** Run → FAIL. Implement `auth.ts`: `normalizeAuth`, `hashAuth`, `sameOrigin(a,b)`, `stripIfCrossOrigin`. Run → PASS. Commit: `feat(backend): transport guards + cross-origin credential stripping`.

### Task 2.4: Resource caps on responses

- [ ] **Step 1:** `transport.limits.test.ts` **[Review Focus #1a]**: a response whose `Content-Length` exceeds `cfg.maxResponseBytes` is rejected before buffering (status recorded, `bytes:null`, `error`-flagged outcome); a response with no `Content-Length` that streams past the cap is aborted.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(backend): response size caps`.

### Task 2.5: Cache — sqlite metadata + file-backed bytes, LRU, caps

**Files:** `packages/backend/src/cache.ts`, `packages/backend/src/util/limits.ts`.

**Interfaces:**
- Produces: `createCache(db, dataDir, cfg): { get(repoId,key):Promise<Uint8Array|null>; put(repoId,key,bytes,type):Promise<void>; stats(repoId):Promise<{count,bytes,maxBytes}>; clear(repoId?):Promise<void> }`. Metadata rows in sqlite; bytes ≥ `cfg.inlineThreshold` written as files under `dataDir`, smaller inline as BLOB; LRU eviction by `lastUsed` when over `cfg.maxCacheBytes`.

- [ ] **Step 1:** `cache.test.ts` (sqlite via a test driver; `dataDir` = tmp): put/get round-trips bytes; a large value lands as a file (assert a file exists, DB column is a ref); exceeding `maxCacheBytes` evicts the least-recently-used; `clear(repoId)` removes only that repo; `stats` reports counts/bytes.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(backend): file-backed object cache with LRU`.

### Task 2.6: Repo registry — repoId, dedup, concurrency, cancellation

**Files:** `packages/backend/src/repos.ts`.

**Interfaces:**
- Produces: `createRegistry(transport,cache,cfg): { connect(baseUrl,auth?):Promise<RepoHandle>; fetchGitPath(repoId,path,opts?):Promise<FetchOutcome&{cacheHit:boolean}>; disconnect(repoId):void; stats(repoId); clear(repoId?) }`. `repoId = hashAuth(auth)+'@'+normalizeUrl(baseUrl)`. In-flight dedup: concurrent identical `(repoId,path,range)` share one promise. A `cfg.concurrency` semaphore bounds parallel sends. `disconnect` aborts pending fetches for the repo.

- [ ] **Step 1:** `repos.test.ts`: (a) `fetchGitPath` returns `cacheHit:false` first, `true` second (served from cache, 0 new server requests — assert via server log). (b) **dedup**: two simultaneous identical fetches cause exactly **one** server request. (c) `connect` with different `auth` yields a different `repoId` and a separate cache namespace (no leak — **[cache isolation]**). (d) `disconnect` cancels a slow in-flight fetch (it rejects with a cancellation error).
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(backend): repo registry, dedup, concurrency, cancel`.

### Task 2.7: Wire production RPC API + fetch-log events

**Files:** `packages/backend/src/{api.ts,index.ts}`, `packages/shared/src/{api.ts,events.ts}`.

**Interfaces:**
- Produces the full contract from spec §6: `connectRepo`, `fetchGitPath` (now cached/deduped, returns `b64`), `disconnectRepo`, `cacheStats`, `clearCache`, `exportToDataDir` (stub until Task 10.x), `getConfig`/`setConfig`. Events: `fetch:log` (one per underlying send: `{url,status,byteLength,cacheHit,fromRange,durationMs}`), `fetch:progress`. `sdk.meta.db()` + `sdk.meta.path()` wired in `index.ts`; `RawSend` = adapter over `sdk.requests.send`.

- [ ] **Step 1:** Backend integration test (with `fakeSend` + a test cache) asserting `fetchGitPath` returns base64 matching the fixture bytes and emits a `fetch:log` payload shape.
- [ ] **Step 2:** Implement; `pnpm build`. Run `pnpm validate` → PASS. Commit: `feat(backend): production RPC API + fetch-log events`.

---

## Phase 3 — Core browsing UI (LIVE CAIDO CHECKPOINT #2)

### Task 3.1: Repo state store

**Files:** `packages/frontend/src/state/repo.ts`.

**Interfaces:**
- Produces a store (follow template convention; composable or Pinia) exposing: `connection` (`disconnected|connecting|connected|error` + message), `repo` (`{repoId,baseUrl,headRef,headOid,objectFormat}`), `refs` (`{branches,tags,head}`), `tree` (a map `path → TreeNode{name,type,oid,childrenLoaded,availability}`), `currentRef`, `openFile`, `requestLog`, `config`. Actions: `connect`, `disconnect`, `selectRef`, `expandDir`, `openPath`, `refresh`, `clearCache`. `availability ∈ available|unavailable|cached|not-retrieved`. **No action performs speculative fetches** beyond what the user triggered.

- [ ] **Step 1:** `store.test.ts` with a fake engine+fetcher: `connect` populates `repo`+`refs`+root tree (only root listed; children `not-retrieved`); `expandDir(path)` loads only that directory's children and marks them (asserts the engine was asked for exactly that tree); `openPath(file)` sets `openFile` and triggers exactly one blob read; a failing object sets node `availability='unavailable'` and does not throw.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(frontend): repository state store`.

### Task 3.2: Toolbar

**Files:** `packages/frontend/src/components/Toolbar.vue`.

- [ ] **Step 1:** Component logic test (extract pure helpers if needed): URL normalization to a `.git/` base; Connect disabled while connecting; shows HEAD ref + short oid + status chip when connected. (Render via `@vue/test-utils` headless.)
- [ ] **Step 2:** Implement with PrimeVue components (`InputText`, `Button`, `Select` for branch/tag/commit, `Tag` for status; `fas` icons). Run → PASS. Commit: `feat(frontend): repository toolbar`.

### Task 3.3: Lazy tree + resizable layout

**Files:** `packages/frontend/src/components/{Tree,TreeNode}.vue`, `views/App.vue`.

- [ ] **Step 1:** Tree logic test: rendering root shows top-level entries with `not-retrieved` children; expanding a node calls `store.expandDir` once and renders returned children; collapsing does not refetch on re-expand (served from store); path filter hides non-matching nodes; availability badge class reflects state.
- [ ] **Step 2:** Implement: `Splitter`/`SplitterPanel` (resizable tree|viewer); file-type `fas` icons by extension; search `InputText`; availability badges via `surface-*`/token classes; context menu (open, copy path, copy oid, download, export dir, view raw object, send object request to Replay — wired in later phases, present as menu items). **Logical working tree**, not `.git/` layout.
- [ ] **Step 3:** Run → PASS. Commit: `feat(frontend): lazy repository tree + resizable layout`.

### Task 3.4: Minimal file viewer (text + binary detection)

**Files:** `packages/frontend/src/components/{Viewer,HexView}.vue`, `packages/frontend/src/git/bytes.ts` (binary sniff).

- [ ] **Step 1:** `viewer.test.ts`: `isBinary(bytes)` (NUL byte / high non-UTF8 ratio) true for the fixture binary file, false for source; a binary blob renders the Hex view, not decoded text; header shows path, oid, byte size, retrieval status; content rendered as **text nodes only** (assert no `v-html`/innerHTML usage path). 
- [ ] **Step 2:** Implement (CodeMirror read-only for text in a later task; here a `<pre>`-based text view + `HexView`). Run → PASS. Commit: `feat(frontend): file viewer with binary detection`.

### Task 3.5: Request log panel + wire everything; LIVE CHECKPOINT #2

**Files:** `packages/frontend/src/components/RequestLog.vue`; `frontend/index.ts` (fetcher = `rpcFetcher(sdk.backend.fetchGitPath)`, subscribe `fetch:log`).

- [ ] **Step 1:** Log test: each `fetch:log` event appends a row (URL, status, size, cache hit/miss); the store enriches rows with semantic context (oid, object type, path) for user-triggered reads.
- [ ] **Step 2:** Implement; assemble `App.vue` (Toolbar + Splitter(Tree|Viewer) + collapsible RequestLog). `pnpm build`.
- [ ] **Step 3: LIVE CHECKPOINT #2 (owner).** Install the zip; connect to the local `loose` and `mixed` fixtures; expand directories, open a text file and the binary file; confirm: native look, lazy behavior visible in the request log, binary shown as hex, responsive UI. Record feedback. 
- [ ] **Step 4:** Commit: `feat(frontend): request log + core browsing wired`.

---

## Phase 4 — (reserved: folded into Phase 6) 

*(Packfile work is Phase 6; numbering kept stable with the spec's layering — Phases 4–5 below are robustness/packs ordered by dependency.)*

## Phase 5 — Decompression & object limits (frontend)

### Task 5.1: Inflate with incremental output cap  → renumbered as **Task 7.1**; see Phase 7.

*(Kept in Phase 7 with the viewer-richness work that exercises it; the Review Focus pin points there.)*

---

## Phase 6 — Packfiles (ranged reader + whole-pack fallback)

### Task 6.1: `.idx` v2 parser

**Files:** `packages/frontend/src/git/packReader.ts`.

**Interfaces:**
- Produces: `parseIdx(bytes:Uint8Array): { packChecksum:string; byOid(oid:string):{offset:number}|null; entries(): {oid:string;offset:number}[]; ordered(): {oid:string;offset:number;nextOffset:number|undefined}[] }`. Parses v2 (magic `\377tOc`, fanout, oid table, crc, offsets, 8-byte large offsets). `ordered()` gives each entry the next offset (object byte length bound).

- [ ] **Step 1:** `idx.test.ts` against the `packed` fixture's real `.idx`: `entries().length` matches `git verify-pack` count; `byOid(knownOid)` returns the correct offset; `packChecksum` matches the idx trailer.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(frontend): pack .idx v2 parser`.

### Task 6.2: Single object read via Range (non-delta)

**Interfaces:**
- Produces: `readPackedRaw(fetcher, packName, idx, oid): Promise<{type:number; data:Uint8Array} | {baseRef:{kind:'ofs'|'ref'; value:number|string}; data:Uint8Array}>`. Range-fetches `[offset, nextOffset)` (or a bounded window when `nextOffset` unknown), parses the pack object header (type + varint size), inflates the compressed body with a size cap; for delta types returns the base reference + delta buffer unresolved.

- [ ] **Step 1:** `pack.read.test.ts`: on `packed` with `range:true`, read a known **non-delta** blob → bytes equal the loose equivalent; assert only a Range request for that window hit the server (plus the one `.idx` fetch).
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(frontend): ranged pack object read (non-delta)`.

### Task 6.3: Delta resolution — OFS/REF, chains, cross-pack, missing, cyclic

**Interfaces:**
- Produces: `resolvePacked(sources, oid): Promise<{type:string; data:Uint8Array}|{unavailable:true;reason:string}>` where `sources` can locate an oid across multiple packs (and fall back to loose via the fetcher). Applies `OFS_DELTA` (base at `offset-value` in same pack) and `REF_DELTA` (base by oid, possibly another pack or loose); walks the chain to a base object, applying delta instructions (copy/insert); **depth-bounded** by `cfg.maxDeltaDepth`; detects cycles via a `seen` set; a missing/unreachable base → `{unavailable}`.

- [ ] **Step 1:** `pack.delta.test.ts` **[Review Focus #4]** on `packed`/`packed-multi`: read a deep-delta object → equals loose; a **cross-pack** REF_DELTA resolves using the second pack's `.idx`; an artificially missing base yields `{unavailable}` (not a hang/throw); a synthetic cyclic chain terminates with an error, not infinite loop; depth beyond `maxDeltaDepth` → `{unavailable,reason:'depth'}`.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(frontend): pack delta resolution (ofs/ref/cross-pack)`.

### Task 6.4: ObjectSource — synthetic-loose presentation + pack-change detection + fallback

**Files:** `packages/frontend/src/git/objectSource.ts`; integrate into `httpFs.ts` + `engine.ts`.

**Interfaces:**
- Produces: `createObjectSource(fetcher, cfg): { readObject(oid):Promise<{type,data}|{unavailable}>; mountInto(fs): void }`. Lists packs from `objects/info/packs`; lazily loads each `.idx`; `readObject` tries loose (fetcher) then packed (`resolvePacked`). **`mountInto`** makes `httpFs.readFile('objects/ab/cd…')` serve a *synthetic loose object* (re-wrap `"<type> <size>\0"+data`, deflate) for packed oids, and makes `readdir('objects/pack')` return `[]` while the ranged reader is active — so isomorphic-git never whole-reads a pack. **Pack-change detection [Review Focus #3]:** cache keyed by `.idx` `packChecksum`; if a refetched `.idx` checksum differs, drop cached offsets and re-resolve. **Range-inconsistency / failure → fallback**: if a Range read returns 200-full or a resolution fails, mark the pack "whole-pack mode": expose it to isomorphic-git (restore `readdir('objects/pack')`) and let it download the whole pack, gated by `cfg.maxPackBytes` + a confirmation callback.

- [ ] **Step 1:** `objectSource.test.ts`: (a) on `packed`, `engine.readBlob(oidInPack)` returns correct bytes **via the ranged path**, and the server log shows **no whole-pack GET** (only `.idx` + ranged slices). (b) on a `range:false` server, the same read triggers the **whole-pack fallback** (confirmation callback invoked; one full `.pack` GET) and still returns correct bytes. (c) **[Review Focus #3]** simulate the `.idx` changing between two reads → the source re-resolves and does not return stale bytes.
- [ ] **Step 2:** Run → FAIL. Implement. Run → PASS. Commit: `feat(frontend): packed-object source with synthetic-loose + fallback`.

### Task 6.5: Lazy-loading regression suite (packs)

- [ ] **Step 1:** `lazy.packs.test.ts` **[core requirement]**: on `packed`, after `connect()`, assert the server saw only HEAD/config/refs/`objects/info/packs` and the one `.idx` — **no `.pack` bytes, no trees, no blobs**. Expanding one directory fetches only that tree's object(s). Opening one file fetches only that blob's slice(s)+bases. Switching branch does not traverse full history.
- [ ] **Step 2:** Run → PASS (fixing any eager behavior found). Commit: `test: lazy-loading regression suite for packed repos`.

---

## Phase 7 — Viewer richness

### Task 7.1: Frontend inflate guard (shared by loose + pack)

**Files:** `packages/frontend/src/git/{bytes.ts,limits.ts}`.

- [ ] **Step 1:** `inflate.test.ts` **[Review Focus #1b]**: `inflateCapped(bytes, maxOut)` inflates a normal object; a crafted stream exceeding `maxOut` aborts with a `ResourceLimitError` after emitting ≤ `maxOut` bytes (incremental, no full-buffer allocation); corrupt stream → clear decode error.
- [ ] **Step 2:** Implement using `DecompressionStream('deflate')` with a running byte counter, pako fallback. Run → PASS. Commit: `feat(frontend): capped incremental inflate`.

### Task 7.2: CodeMirror viewer — highlight, line numbers, in-file search, wrap

- [ ] **Step 1:** Viewer logic test: language chosen by extension (curated map; unknown → plain text); wrap toggle flips the extension; search opens the CodeMirror search panel. (Externalized `@codemirror/*`.)
- [ ] **Step 2:** Implement read-only CodeMirror 6 in `Viewer.vue`; line numbers; search; word-wrap toggle. Run → PASS. Commit: `feat(frontend): CodeMirror source viewer`.

### Task 7.3: Raw / Hex / JSON views, copy, download

- [ ] **Step 1:** Test: view switch (Source/Raw/Hex/JSON); JSON view pretty-prints valid JSON and falls back gracefully on invalid; copy puts decoded text on the clipboard; download produces a Blob with the decoded bytes and the correct filename.
- [ ] **Step 2:** Implement (`JsonView.vue`, `HexView.vue` reuse). Commit: `feat(frontend): raw/hex/json views, copy, download`.

---

## Phase 8 — Robustness & incomplete repositories

### Task 8.1: Synthesized `readdir` + ref/pack discovery

**Files:** `httpFs.ts`, new `packages/frontend/src/git/discovery.ts`.

- [ ] **Step 1:** `discovery.test.ts`: on a fixture **with** `update-server-info`, `readdir('refs/heads')` is synthesized from `info/refs`/`packed-refs` and lists the branches; `readdir('objects/pack')` from `objects/info/packs` lists the packs.
- [ ] **Step 2:** Implement. Run → PASS. Commit: `feat(frontend): synthesized directory discovery`.

### Task 8.2: Bootstrap probe list (no listing / no info files)

- [ ] **Step 1:** `bootstrap.test.ts` **[Review Focus #5a]**: on a `no-listing` fixture **without** `info/refs`, `connect()` still finds the default-branch refs by probing git-dumper's path list (`refs/heads/{main,master,…}`, `logs/…`, `packed-refs`, etc.) and recursive ref discovery from fetched ref-ish files; refs that 404 are skipped, not fatal.
- [ ] **Step 2:** Implement `discovery.bootstrapRefs(fetcher)`. Run → PASS. Commit: `feat(frontend): ref bootstrap probe list`.

### Task 8.3: Index-based reconstruction

**Files:** `engine.ts`, store.

- [ ] **Step 1:** `index.reconstruct.test.ts` **[Review Focus #5b]**: on `index-only` (commits deleted), the store builds a tree from `.git/index` (paths + blob oids via isomorphic-git `listFiles`/index read); nodes are tagged **source='index'**; opening such a file fetches its blob and shows it; the UI label distinguishes "from index" vs "from commit `<oid>`".
- [ ] **Step 2:** Implement `engine.readIndexEntries()` + store fallback when the HEAD tree can't resolve. Run → PASS. Commit: `feat(frontend): index-based path reconstruction`.

### Task 8.4: Missing/detached HEAD, partial repos, SHA-256 detection, HTTP degradation

- [ ] **Step 1:** `degradation.test.ts`: `no-head` → `connect` reports "HEAD unavailable" but still lists refs (and offers index/ref fallback); `detached` → HEAD shown as a raw oid, browseable; a repo with some objects 404 → those nodes `unavailable`, rest browseable; `sha256` fixture → `objectFormat:'sha256'` and a clear unsupported status, no crash; backend `fetchGitPath` surfacing 403/429/500/connection-fail maps to typed, user-visible statuses (429 → backoff already in transport).
- [ ] **Step 2:** Implement the gaps. Run → PASS. Commit: `feat: graceful degradation for incomplete repositories`.

---

## Phase 9 — History & diff

### Task 9.1: Lazy commit log + metadata

- [ ] **Step 1:** `history.test.ts`: `engine.log(ref, depth)` returns commits incrementally; loading N commits fetches only those commit objects (assert via server log — **no full-graph walk**, no trees/blobs); commit metadata (author/date/message/parents) displayed.
- [ ] **Step 2:** Implement `History.vue` with pagination ("load more"). Commit: `feat(frontend): lazy commit history`.

### Task 9.2: Branch/tag/commit switching

- [ ] **Step 1:** Test: `selectRef` re-roots the tree at the chosen ref/commit without refetching unrelated objects; annotated tag resolves to its commit; a raw oid (detached) is accepted.
- [ ] **Step 2:** Implement in Toolbar+store. Commit: `feat(frontend): ref/commit switching`.

### Task 9.3: File history + two-revision diff

- [ ] **Step 1:** `diff.test.ts`: file history lists the commits that touched a path (lazy, path-filtered log); selecting two revisions fetches exactly those two blobs and renders a line diff with highlighting; binary revisions show "binary differs", not garbage.
- [ ] **Step 2:** Implement `DiffView.vue` (a diff lib, e.g. `diff`); syntax-highlighted. Commit: `feat(frontend): file history + revision diff`.

---

## Phase 10 — Metadata viewer, export, Caido integrations (LIVE CAIDO CHECKPOINT #3)

### Task 10.1: Raw metadata viewer

- [ ] **Step 1:** `metadata.test.ts`: the view fetches and shows `HEAD`, `config`, `index`, `packed-refs`, `description`, `info/refs`, `logs/HEAD`, and the refs list, each with a **decoded/structured** and a **raw** representation (index decoded to entries; config parsed to sections); missing files shown as "unavailable", not errors.
- [ ] **Step 2:** Implement `Metadata.vue`. Commit: `feat(frontend): raw git metadata viewer`.

### Task 10.2: Export — sanitized, capped, dual delivery

**Files:** `ExportDialog.vue`; backend `exportToDataDir`.

- [ ] **Step 1:** `export.test.ts`: filename/path sanitization rejects absolute paths and `..` and confines under the export root (malicious tree-entry names neutralized); a directory export zips only cached/available files; size cap enforced; the backend `exportToDataDir` writes under `sdk.meta.path()` and returns the path (tested with a fake fs).
- [ ] **Step 2:** Implement: frontend Blob-download via `fflate`; fallback to `exportToDataDir`. Commit: `feat: export (file/dir/cached/full) with sanitization + dual delivery`.

### Task 10.3: Context menu "open repo from request" + Replay + scope

- [ ] **Step 1:** Logic test: deriving a `.git/` base URL and an `AuthTemplate` (headers/cookies) from a selected request shape; the Replay action builds the right `createSession` source for a given object fetch.
- [ ] **Step 2:** Implement in `frontend/index.ts`: `sdk.commands.register('git-explorer.open-from-request', …)`, `sdk.commandPalette.register`, `sdk.menu.registerItem({type:'RequestRow'})` and `{type:'Request'}`; a per-log-row "Send to Replay" via `sdk.replay.createSession`. Scope honored implicitly (backend send). Commit: `feat: open-from-request context menu + Replay integration`.

### Task 10.4: LIVE CHECKPOINT #3 (owner) — full acceptance in Caido

- [ ] **Step 1:** `pnpm build`. Hand the owner a checklist: install over the previous version (plugin lifecycle/upgrade); switch Caido projects and confirm **project isolation** (cache/repo list scoped per project); connect to `packed`, `packed-multi`, `no-listing`, `index-only`, `detached`, `sha256`, `branches-tags`, and `corrupt` fixtures; verify history/diff, metadata, export (both delivery paths), open-from-request, Replay, request-log transparency, and responsiveness; authenticated fixture (auth forwarding + isolation). Record results; file follow-ups for any UI polish.
- [ ] **Step 2:** Address blocking feedback. Commit fixes.

---

## Phase 11 — Documentation, packaging, final review

### Task 11.1: Docs + license inventory + known limitations

- [ ] **Step 1:** Write `README.md` (what it is, authorized-use note, install from `dist/plugin_package.zip`, build from source, usage walkthrough, config options), `docs/ARCHITECTURE.md` (layers, seams, lazy model, pack strategy — summarize from the spec), `docs/KNOWN-LIMITATIONS.md` (SHA-256 unsupported; whole-pack on no-Range servers; dumb-HTTP only; no smart protocol; browser-download dependent on webview), `THIRD-PARTY-LICENSES.md` (isomorphic-git MIT, CodeMirror, fflate, pako, etc.; note git-dumper/RepoExplorer MIT reimplemented, browsegit ideas-only).
- [ ] **Step 2:** Commit: `docs: readme, architecture, limitations, licenses`.

### Task 11.2: Whole-branch code review + fixes

- [ ] **Step 1:** Run `pnpm validate` (typecheck + full test suite) → all green; `pnpm build` → zip.
- [ ] **Step 2:** Request a fresh whole-branch review (superpowers:requesting-code-review) focused on the Review Focus items + lazy-loading guarantees + security boundaries. Triage and fix.
- [ ] **Step 3:** Final commit + branch ready to merge (superpowers:finishing-a-development-branch).

---

## Self-review notes

- **Spec coverage:** toolbar/tree/viewer (P3,P7), git handling incl. loose/packed/delta/index/refs/tags/detached (P1,P6,P8), lazy+cache (P2,P6.5), Caido integration incl. Replay/menu/scope/log/project state (P2.7,P3.5,P10.3,P10.4), history/diff (P9), metadata viewer (P10.1), export (P10.2), reliability/security (P2.3,P2.4,P5/P7.1,P6.3,P6.4,P10.2), testing + fixtures (P0, each task), deliverables (P11). SHA-256 detection (P8.4). All spec sections map to a task.
- **Review Focus:** all five pinned (2.4/7.1, 2.3, 6.4, 6.3, 8.2/8.3).
- **Live-Caido validation** appears at three checkpoints (P1.6, P3.5, P10.4) per the owner's "test inside Caido" requirement; headless tests gate every task in between.
```
