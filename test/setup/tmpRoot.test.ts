import { tmpdir } from "node:os";

import { expect, inject, it } from "vitest";

// Fixture repos are created with mkdtemp(join(tmpdir(), ...)) all over the
// suite. They must land under the per-run root that global teardown deletes,
// or every run leaks megabytes into /tmp (a quota-limited tmpfs).
it("points tmpdir() at the per-run root that global teardown removes", () => {
  const root = inject("tmpRoot");
  expect(root).toMatch(/gix-run-/);
  expect(tmpdir()).toBe(root);
});
