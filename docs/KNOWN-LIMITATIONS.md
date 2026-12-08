# Known limitations

- **SHA-256 repositories are not supported (v1).** `isomorphic-git` is SHA-1
  only. The plugin detects `objectformat = sha256` from `.git/config` and
  reports a clear "not supported in v1" status instead of failing obscurely.
- **Dumb HTTP only.** The plugin reads a statically exposed `.git/` directory
  over HTTP(S). It does not speak the Git smart protocol
  (`git-upload-pack`/`info/refs?service=…`) and cannot clone from a normal Git
  server — only from a web server that serves the `.git/` contents as files.
- **Whole-pack fallback on servers without Range.** When a server ignores HTTP
  Range requests, individual objects can't be sliced out of a packfile; the
  plugin falls back to downloading the whole pack. This is size-capped and
  requires explicit confirmation, but a very large pack on such a server
  cannot be browsed object-by-object.
- **Browser-side download depends on the webview.** "Download file" and
  "Export ZIP" deliver via a browser `Blob` download inside the Caido webview.
  A backend write-to-data-directory fallback is not implemented in v1.
- **Export is capped.** An export is bounded by file count (default 20,000)
  and total uncompressed bytes (default 512 MiB); hitting either cap truncates
  the archive (and says so).
- **Diff is line-level.** The two-revision diff is an LCS line diff with
  add/delete colouring; it is not a token-level or syntax-aware diff, and very
  large files are refused rather than diffed (an O(n·m) guard).
- **File-history depth boundary.** `isomorphic-git`'s path-filtered `log`
  returns one extra commit at the walk boundary (depth+1); file-history paging
  may show one commit beyond the nominal page size. Cosmetic.
- **Submodules.** `commit` (gitlink) tree entries are shown but not traversed;
  submodule contents live in a different repository.
- **Annotated-tag chains.** Tags are peeled to their target commit; unusual
  deep tag-of-tag chains are followed up to a small bound.
- **Signatures and encryption.** Commit/tag GPG signatures are not verified;
  encrypted or otherwise non-standard object storage is not handled.
