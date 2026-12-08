# Caido Git Explorer

A [Caido](https://caido.io) plugin for browsing an exposed remote `.git/`
directory over HTTP(S) — a working-tree browser, source viewer and history
explorer that fetches, decompresses and decodes Git objects **lazily, on
demand** as you navigate, without dumping the whole repository.

[![Validate](https://github.com/kaimi-/caido-git-explorer/actions/workflows/validate.yml/badge.svg)](https://github.com/kaimi-/caido-git-explorer/actions/workflows/validate.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)

> ⚠️ **Authorized use only.** Point this at targets you have explicit
> permission to test. All retrieved content is treated as untrusted and is
> **never executed**; credentials are confined to the repository's own origin
> and never sent cross-origin.

![Git Explorer — lazy working-tree browser, source viewer and live request log](docs/screenshots/explorer.png)

<p align="center">
  <a href="docs/screenshots/history.png"><img src="docs/screenshots/history.png" width="46%" alt="Commit history, lazily paged"></a>
  &nbsp;
  <a href="docs/screenshots/metadata.png"><img src="docs/screenshots/metadata.png" width="46%" alt="Raw .git metadata viewer (logs/HEAD)"></a>
</p>
<p align="center"><sub>Lazy commit history · raw <code>.git</code> metadata viewer — click to enlarge</sub></p>

## Why

Conventional `.git` dumpers download the entire repository before you can look
at anything. Git Explorer flips that: it reads just enough metadata to show the
tree, then fetches each object only when you open it — so you start browsing a
large or partially-exposed repository in seconds, and you never pull hundreds of
megabytes you didn't ask for.

## Features

- **Genuinely lazy.** Connecting reads only `HEAD` → root commit → root tree.
  Expanding a directory fetches one subtree; opening a file fetches one blob. No
  recursive walks, no background downloads.
- **Packed repos, no whole-pack downloads.** Individual objects are sliced out
  of packfiles with HTTP Range requests — deltas (OFS/REF) resolved, SHA-1
  verified. Falls back to a size-capped, confirmed whole-pack fetch only when a
  server ignores Range.
- **Partial repos stay useful.** Missing refs, objects or directory listings
  never block the rest; the tree is reconstructed from `.git/index` when no
  commit resolves, and refs are bootstrapped when there's no `info/refs`.
- **Source viewer.** Syntax highlighting, line numbers, in-file search, word
  wrap, raw / hex / JSON views, copy and decoded download. Binary files render
  as hex, never mis-decoded text.
- **History, diff & reflog.** Lazy commit log, branch/tag/commit switching,
  per-file revision diff, and reflog mining that recovers commits unreachable
  from any current ref (reset / rebased / amended / force-pushed work).
- **Metadata & export.** Raw `.git` metadata viewer (`HEAD`, `config`, `index`,
  `packed-refs`, `info/refs`, `logs/HEAD`); sanitized, size-capped ZIP export of
  the available tree.
- **Native Caido integration.** Every request goes through the Caido backend (no
  CORS); a request log shows each fetch with cache hit/miss; right-click an HTTP
  request to open its repository, and send any object request to Replay.

## Install

Download `plugin_package.zip` from a release (or build it — see below), then in
Caido: **Settings → Plugins → Install Package** and select the zip. A **Git
Explorer** item appears in the sidebar.

## Build

```bash
pnpm install
pnpm build      # -> dist/plugin_package.zip
pnpm validate   # typecheck + test
```

See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) for the full workflow.

## Usage

1. Open **Git Explorer** in the sidebar.
2. Enter a base URL such as `https://target.test/.git/` and **Connect** — or
   right-click a request and choose **Open Git repository from request**.
3. Browse the tree, open files, and use the **History**, **Metadata** and
   **Export** controls. The request log shows exactly what is fetched.

Repository state and cache are scoped to the current Caido project.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — layers, the lazy model and the
  packfile strategy.
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) — build, install and usage.
- [`docs/KNOWN-LIMITATIONS.md`](docs/KNOWN-LIMITATIONS.md) — what is and isn't
  supported (e.g. SHA-256 repositories, dumb-HTTP only).
- [`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md) — dependency licenses.

## Security

Remote repository data is untrusted input and is never executed. The plugin
guards against decompression bombs, oversized and cyclic objects, path traversal
on export, and HTML/JS injection in previews, and it strips credentials on any
cross-origin redirect. See [`docs/KNOWN-LIMITATIONS.md`](docs/KNOWN-LIMITATIONS.md).

## Acknowledgements

Reconstruction algorithms are reimplemented in TypeScript from
[`git-dumper`](https://github.com/arthaud/git-dumper) and
[`RepoExplorer`](https://github.com/ChrisCZ2/RepoExplorer) (both MIT);
[`browsegit`](https://github.com/namazso/browsegit) informed the approach. Git
object handling uses [`isomorphic-git`](https://github.com/isomorphic-git/isomorphic-git).

## License

MIT — see [`LICENSE`](LICENSE).
