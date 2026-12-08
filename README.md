# Git Explorer for Caido

A [Caido](https://caido.io) plugin for interactively browsing exposed remote
`.git/` directories over HTTP(S) during **authorized** security assessments.

It fetches, decompresses and decodes Git objects **lazily, on demand** as you
navigate — a working-tree browser on the left, a source/hex/diff viewer on the
right — so you can start exploring a repository without dumping the whole thing.

> ⚠️ **Authorized use only.** Only point this at targets you have explicit
> permission to test. All retrieved repository content is treated as untrusted
> and is **never executed**. Credentials are confined to the repository's own
> origin and never forwarded across a cross-origin redirect.

## Features

- **Lazy, on-demand retrieval.** Connecting fetches only `HEAD` → the root
  commit → the root tree. Expanding a directory fetches exactly that one
  subtree; opening a file fetches exactly that one blob. Nothing is
  pre-loaded, and no background or speculative downloads happen.
- **Packed repositories without whole-pack downloads.** A `.idx`-driven
  reader fetches individual objects out of packfiles with HTTP Range requests,
  resolves `OFS_DELTA`/`REF_DELTA` chains, and only falls back to a whole-pack
  download (size-capped, after a size check) when the server ignores Range.
- **Partial repositories stay useful.** Missing refs, unavailable objects,
  missing pack indexes and servers without directory listing are expected: a
  missing object marks one node and never blocks the rest. When no commit is
  resolvable, the tree is reconstructed from `.git/index`.
- **Working-tree browser.** Expand/collapse, file-type icons, path filter,
  availability indicators, resizable split, and a provenance label (from a
  commit vs. reconstructed from the index).
- **Source viewer.** Read-only CodeMirror with syntax highlighting, line
  numbers, in-file search and a word-wrap toggle; plus raw, hex and
  pretty-printed JSON views, copy, and decoded download. Binary files render
  as a hex dump, never as mis-decoded text.
- **History & diff.** Lazy commit history, branch/tag/commit switching
  (annotated tags are peeled to their commit), per-file revision history and a
  two-revision line diff (binary revisions report "binary differs").
- **Reflog recovery.** Mines `logs/HEAD` (and branch logs) to surface commits
  the ancestry walk can't reach — reset/rebased/amended/force-pushed work that
  is unreachable from any current ref. Each recovered commit is labeled
  live/historical and can be browsed.
- **Metadata viewer.** `HEAD`, `config`, `index`, `packed-refs`,
  `description`, `info/refs`, `logs/HEAD` with decoded/structured and raw
  representations.
- **Export.** Download an individual decoded file, or export the available
  tree as a ZIP (explicit, confirmed, path-sanitized, size-capped, skips
  unavailable objects).
- **Native Caido integration.** All remote requests go through the Caido
  backend (no CORS). A **request log** mirrors every fetch (URL, status, size,
  cache hit/miss, duration, object id/type). A context-menu command opens a
  repository **from a selected HTTP request** (reusing its credential headers),
  and any logged object request can be **sent to Replay**.

## Build

```bash
pnpm install
pnpm build      # -> dist/plugin_package.zip
pnpm test       # headless test suite
pnpm typecheck  # strict TypeScript across all packages
```

> **Note:** if the test or build run fails with every suite erroring at once
> and `Unknown system error -122` (a `/tmp` quota limit under test
> parallelism), re-run with a disk-backed temp dir:
> `TMPDIR="$PWD/.tmptest" pnpm test`.

## Install

In Caido: **Settings → Plugins → Install Package**, and select the built
`dist/plugin_package.zip`. A **Git Explorer** item appears in the sidebar.

## Usage

1. Open **Git Explorer** from the sidebar.
2. Enter the repository base URL (e.g. `https://target.test/.git/`) and press
   **Connect**. The status chip, current `HEAD` ref and short commit hash
   appear in the toolbar.
   - Or, from the HTTP history / request pane, right-click a request to the
     target and choose **Open Git repository from request** — the base URL and
     any auth headers are derived for you.
3. Browse the tree on the left; open a file to view it on the right. Watch the
   **request log** at the bottom to see exactly which objects are fetched (and
   which come from cache) as you click.
4. Use the view switch (**Explorer / History / Metadata**), the ref selector,
   the per-file **History** button (for revision diffs), and **Export ZIP** as
   needed.
5. **Refresh** re-reads from the server; **Clear cache** drops cached objects;
   **Disconnect** clears repository state.

Repository state and cache are scoped to the current Caido project.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — layers, seams, the lazy
  model and the packfile strategy.
- [`docs/KNOWN-LIMITATIONS.md`](docs/KNOWN-LIMITATIONS.md) — what is and isn't
  supported (e.g. SHA-256 repositories).
- [`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md) — dependency and
  reference-project licenses.
- `docs/superpowers/` — the design doc and implementation plan.

## License

See [`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md) for third-party
components. This plugin reuses algorithms from `git-dumper` and `RepoExplorer`
(MIT) reimplemented in TypeScript; `browsegit` informed the approach only.
