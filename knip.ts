import type { RawConfigurationOrFn } from "knip/dist/types/config.js";

const config: RawConfigurationOrFn = {
  // Types and interfaces that appear in a module's own exported signatures are
  // part of that module's API; still report them once nothing uses them at all.
  ignoreExportsUsedInFile: { interface: true, type: true },
  workspaces: {
    ".": {
      entry: ["caido.config.ts", "eslint.config.mjs"],
      // `shared` is the workspace alias the tests import (see the per-package
      // entries below for the same convention).
      ignoreDependencies: ["tailwindcss", "shared"],
    },
    "packages/shared": {
      entry: ["src/index.ts", "tsdown.config.ts"],
      project: ["src/**/*.ts"],
    },
    "packages/backend": {
      entry: ["src/index.ts"],
      project: ["src/**/*.ts"],
      ignoreDependencies: ["caido", "shared"],
    },
    "packages/frontend": {
      entry: ["src/index.ts"],
      project: ["src/**/*.{ts,tsx,vue}"],
      // `buffer` is the npm polyfill isomorphic-git needs (imported in
      // src/index.ts); Knip mistakes `import "buffer"` for the Node built-in.
      ignoreDependencies: ["shared", "@caido/tokens", "buffer"],
    },
  },
};

export default config;
