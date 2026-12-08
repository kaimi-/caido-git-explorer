# Git Explorer

Interactively browse an exposed remote `.git/` directory over HTTP(S) — a
working-tree browser and source/history viewer that fetches, decompresses and
decodes Git objects **lazily, on demand** as you navigate, without dumping the
whole repository.

> ⚠️ **Authorized use only.** Point this only at targets you have explicit
> permission to test. All retrieved content is treated as untrusted and is
> **never executed**; credentials are confined to the repository's own origin.

## What it does

- **Lazy retrieval** — connecting reads only `HEAD` → root commit → root tree.
  Expanding a directory fetches one subtree; opening a file fetches one blob.
  No recursive or background downloads.
- **Packed repos without whole-pack downloads** — individual objects are read
  from packfiles with HTTP Range requests (deltas resolved, SHA-1 verified).
- **Partial repos stay useful** — missing refs/objects/listings never block the
  rest; the tree is reconstructed from `.git/index` when no commit resolves.
- **Viewer** — syntax highlighting, line numbers, in-file search, raw/hex/JSON,
  copy, download. Binary files render as hex, not mis-decoded text.
- **History & diff** — lazy commit log, branch/tag/commit switching, per-file
  revision diff, and **reflog recovery** of commits unreachable from any ref.
- **Metadata & export** — raw `.git` metadata viewer; sanitized, capped ZIP
  export of the available tree.
- **Native integration** — all requests go through the Caido backend; a request
  log shows every fetch; right-click a request to open its repo, and send any
  object request to Replay.

## Quick start

1. Open **Git Explorer** in the sidebar.
2. Enter a base URL such as `https://target.test/.git/` and **Connect** — or
   right-click a request and choose **Open Git repository from request**.
3. Browse the tree, open files, and use the **History**, **Metadata** and
   **Export** controls. The request log shows exactly what is fetched.

Repository state and cache are scoped to the current Caido project.

## More

Build, install and development notes are in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md);
architecture in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); limitations in
[`docs/KNOWN-LIMITATIONS.md`](docs/KNOWN-LIMITATIONS.md).
