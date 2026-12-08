import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // Frontend path alias (mirrors the frontend vite/tsconfig `@/` → src).
      "@": fileURLToPath(new URL("./packages/frontend/src", import.meta.url)),
      // `caido:utils` is a Caido-runtime virtual module; stub it so backend
      // modules that import RequestSpec can be unit-tested headlessly.
      "caido:utils": fileURLToPath(
        new URL("./test/stubs/caido-utils.ts", import.meta.url),
      ),
      // `sqlite` is a Caido-runtime virtual module; cache.ts imports only its
      // `Database` type. Stub the path so vite can resolve it headlessly.
      sqlite: fileURLToPath(new URL("./test/stubs/sqlite.ts", import.meta.url)),
    },
  },
  test: {
    // Default to a Node environment; component tests opt into a DOM via a
    // `// @vitest-environment happy-dom` pragma at the top of the file.
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    // Fixture repos go under one per-run temp dir that teardown deletes.
    globalSetup: ["test/setup/tmpRoot.global.ts"],
    setupFiles: ["test/setup/tmpRoot.ts"],
  },
});
