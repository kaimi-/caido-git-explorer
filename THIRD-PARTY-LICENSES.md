# Third-party dependencies and licenses

This plugin bundles the following third-party packages into its frontend. All
are under the MIT License unless noted. License texts ship inside each
package under `node_modules/`.

## Runtime dependencies (bundled in the plugin)

| Package | Version | License | Use |
| --- | --- | --- | --- |
| `isomorphic-git` | 1.45.3 | MIT | Git object model read over the virtual FS |
| `buffer` | 6.0.3 | MIT | `Buffer` polyfill isomorphic-git expects |
| `vue` | 3.5.22 | MIT | UI framework |
| `primevue` | 4.1.0 | MIT | UI components (unstyled, Caido "Classic" preset) |
| `@codemirror/state` | ^6.7 | MIT | Source viewer editor state |
| `@codemirror/view` | 6.38.5 | MIT | Source viewer |
| `@codemirror/language` | ^6.13 | MIT | Syntax highlighting infrastructure |
| `@codemirror/commands` | ^6.11 | MIT | Editor keymaps |
| `@codemirror/search` | ^6.7 | MIT | In-file search |
| `@codemirror/lang-javascript` | ^6.2 | MIT | JS/TS highlighting |
| `@codemirror/lang-json` | ^6.0 | MIT | JSON highlighting |
| `@codemirror/lang-html` | ^6.4 | MIT | HTML/XML/Vue highlighting |
| `@codemirror/lang-css` | ^6.3 | MIT | CSS highlighting |
| `@codemirror/lang-python` | ^6.2 | MIT | Python highlighting |
| `@codemirror/lang-markdown` | ^6.5 | MIT | Markdown highlighting |

The ZIP writer, the line diff, the packfile `.idx`/delta reader, the Git index
parser and the decompression-bomb guard are **first-party** TypeScript in this
repository (no `fflate`/`pako`/`diff` dependency) — they use only the platform
`CompressionStream`/`DecompressionStream` codecs.

## Caido SDK (peer, provided by the host — not redistributed)

| Package | Version | Notes |
| --- | --- | --- |
| `@caido/sdk-frontend` | 0.57.1 | Frontend plugin SDK |
| `@caido/sdk-backend` | 0.57.0 | Backend plugin SDK |
| `@caido/primevue` | 0.5.1 | Caido PrimeVue preset |
| `@caido/tokens` | 0.1.0 | Caido design tokens |

## Reference projects

Studied while designing this plugin; see the design doc under
`docs/superpowers/`.

| Project | License | Relationship |
| --- | --- | --- |
| [`git-dumper`](https://github.com/arthaud/git-dumper) | MIT | Reconstruction approach and the known-ref probe list were reimplemented in TypeScript; no code copied. |
| [`RepoExplorer`](https://github.com/ChrisCZ2/RepoExplorer) | MIT | On-demand object retrieval idea reimplemented. |
| [`browsegit`](https://github.com/namazso/browsegit) | — | Informed the client-side engine approach only; no code used. |
| [`isomorphic-git`](https://github.com/isomorphic-git/isomorphic-git) | MIT | Used directly as a dependency (see above). |

If you redistribute this plugin, include this file and the bundled packages'
own license texts.
