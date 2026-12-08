import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Default to a Node environment; component tests opt into a DOM via a
    // `// @vitest-environment happy-dom` pragma at the top of the file.
    environment: "node",
    include: ["test/**/*.test.ts", "packages/**/src/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
