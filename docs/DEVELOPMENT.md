# Development & usage

## Build

```bash
pnpm install
pnpm build      # -> dist/plugin_package.zip
pnpm test       # headless test suite
pnpm typecheck  # strict TypeScript across all packages
```

> **Note:** tests create their fixture repositories under a single per-run
> temp directory that is deleted when the run finishes, so nothing accumulates
> in `/tmp`. If a run is killed mid-way and `/tmp` is small or quota-limited
> (`Unknown system error -122`), remove leftover `gix-run-*` directories, or
> point `TMPDIR` at a disk-backed directory.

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
   the per-file **History** button (for revision diffs), the **History →
   Reflog** panel (recovered commits), and **Export ZIP** as needed.
5. **Refresh** re-reads from the server; **Clear cache** drops cached objects;
   **Disconnect** clears repository state.

Repository state and cache are scoped to the current Caido project.

## Documentation

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — layers, seams, the lazy model and the
  packfile strategy.
- [`KNOWN-LIMITATIONS.md`](KNOWN-LIMITATIONS.md) — what is and isn't supported
  (e.g. SHA-256 repositories).
- [`../THIRD-PARTY-LICENSES.md`](../THIRD-PARTY-LICENSES.md) — dependency and
  reference-project licenses.

## License

See [`../THIRD-PARTY-LICENSES.md`](../THIRD-PARTY-LICENSES.md) for third-party
components. This plugin reuses algorithms from `git-dumper` and `RepoExplorer`
(MIT) reimplemented in TypeScript; `browsegit` informed the approach only.
