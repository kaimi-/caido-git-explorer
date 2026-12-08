# Architecture

Git Explorer is a Caido plugin with two runtimes: a **backend** (QuickJS/LLRT,
ES2023) that is a thin, cached HTTP transport, and a **frontend** (Vue 3 +
PrimeVue 4 + Tailwind v4) that runs the Git engine over a read-only virtual
filesystem and renders the UI. The Git engine runs in the frontend — the
browser runtime — because that is where `isomorphic-git` and the Web
Streams decompression codec are reliably available; the backend only moves
bytes.

## Layers

```
┌─────────────────────────── Frontend (Chromium) ───────────────────────────┐
│  Vue components (Toolbar, Tree, Viewer, History, Metadata, RequestLog,     │
│                  DiffView, ExportDialog, FileHistoryDialog, Diagnostics)   │
│        │                                                                   │
│  Repository store (state/repo.ts) — connection, refs, lazy tree, open      │
│        │           file, request log; the only layer that triggers fetches │
│        │                                                                   │
│  Git engine (git/engine.ts) — isomorphic-git wrappers: connect, listRefs,  │
│        │       resolveRef, readCommit/Tree/Blob/Tag, log, fileHistory,     │
│        │       readIndexEntries                                            │
│        │                                                                   │
│  Virtual FS (git/httpFs.ts) + object source (git/objectSource.ts)          │
│        │       — read-only fs isomorphic-git talks to; loose objects       │
│        │       read through, packed objects served as synthetic loose      │
│        │                                                                   │
│  Pack reader (git/packReader.ts, packResolve.ts) — .idx parse, ranged      │
│        │       object reads, OFS/REF delta resolution                      │
│  Discovery (git/discovery.ts) + index parser (git/gitIndex.ts)             │
│        │                                                                   │
│  Fetcher seam (git/fetcher.ts) → repoBackend (state/repoBackend.ts)        │
└────────┼───────────────────────────────────────────────────────────────────┘
         │  RPC (bytes as base64)
┌────────┼───────────────────────────────────────────────────────────────────┐
│  Backend transport (backend/transport.ts) — sdk.requests.send, per-repo     │
│         cache, request dedup, Range, redirect policy, retry/backoff,         │
│         resource limits; emits fetch:log events                              │
└──────────────────────────────── Backend (QuickJS) ──────────────────────────┘
```

Clear separation is kept between: Caido integration (`integration/`,
`plugins/sdk`), HTTP transport (backend), Git object retrieval (object
source + pack reader), Git object parsing (engine + gitIndex), packfile
processing (packReader/packResolve), the virtual filesystem (httpFs), state
management (state/repo), caching (backend transport), and frontend components.

## The lazy model

Laziness is a property of the whole stack, not an optimization:

- `connect` reads `HEAD` → root commit → root tree, and nothing else.
- `expandDir(path)` reads exactly one tree object and never re-reads a
  directory already loaded.
- `openPath(path)` reads exactly one blob.
- `log`/`fileHistory` read only commit objects (and, for file history, the
  trees along one path) up to a bounded depth — never the full graph, never
  blobs.
- Export is the single deliberate whole-tree walk, and only after the user
  confirms a file count.

The virtual FS makes this hold even through `isomorphic-git`: `readdir` of
`objects/pack` returns empty, so the engine never asks the pack to be read as
a whole; packed objects are produced one at a time by the object source.

## Packfile strategy

The object source first tries a loose object (`objects/aa/bbbb…`). On a miss it
consults the pack set discovered from `objects/info/packs` (or a synthesized
listing). Each `.idx` is parsed to map oid → pack offset. One object is read
with a single HTTP **Range** request covering `[offset, nextOffset)`, inflated
under a size cap, and — if it is an `OFS_DELTA`/`REF_DELTA` — its base is
resolved (recursively, depth- and cycle-bounded) and the delta applied. The
reconstructed object is handed to `isomorphic-git` as a **synthetic loose
object** (`deflate("<type> <size>\0" + data)`), so the engine reads it with no
knowledge that it came from a pack.

If the server ignores Range and returns the whole pack (a full `200`), the
reader detects this, and — subject to a configurable size cap and an explicit
user confirmation — switches that pack to whole-pack mode in memory. Large
packs are never downloaded silently.

## Incomplete repositories

Discovery tolerates missing pieces: `info/refs`, `packed-refs` and
`info/packs` are parsed when present; when `info/refs` is absent the engine
probes a known-ref list (the `git-dumper` set) and reads `HEAD` to find the
default branch. When no commit/tree is resolvable at all, the store
reconstructs the working tree directly from `.git/index` and flags it in the
UI. A missing or corrupt object marks its node unavailable and is skipped
everywhere (tree expansion, history, export).

## Security boundaries

- Remote content is untrusted and only ever displayed as text (no raw-HTML
  binding, no execution).
- Decompression is incremental with a running byte cap (`inflateCapped`), so a
  decompression bomb is stopped before it is fully expanded.
- Object sizes, delta depth, delta cycles, export bytes/file-count and diff
  size are all bounded.
- Export paths are sanitized (no absolute paths, `..` resolved within the
  archive root, control characters stripped).
- Credential headers derived from a request are confined to the repository's
  own origin and are never forwarded across a cross-origin redirect; the cache
  key incorporates the auth context so entries are isolated by credentials.

## Runtime contract

Bytes cross the RPC boundary as base64 because the channel is JSON-only; the
per-repo cache on the backend absorbs repeated reads so the extra encoding
cost is paid at most once per object. Repository state and cache are scoped to
the active Caido project.
