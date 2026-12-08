# Git Explorer for Caido

A [Caido](https://caido.io) plugin for interactively browsing exposed remote
`.git/` directories over HTTP(S) during **authorized** security assessments.

It fetches, decompresses and decodes Git objects **lazily, on demand** as you
navigate — tree on the left, file viewer on the right — so you can start
exploring a repository without dumping the whole thing.

> ⚠️ **Authorized use only.** Only point this at targets you have explicit
> permission to test. All retrieved repository content is treated as
> untrusted and is never executed.

Status: **in development.** Full usage, build and installation documentation
lands with the first release. See `docs/` for the architecture and
implementation plan.

## Build

```bash
pnpm install
pnpm build      # -> dist/plugin_package.zip
pnpm test       # headless test suite
```

Install the resulting `dist/plugin_package.zip` in Caido via
**Settings → Plugins → Install from file**.
