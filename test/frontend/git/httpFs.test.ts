import { describe, expect, it } from "vitest";

import type { GitFetcher } from "../../../packages/frontend/src/git/fetcher";
import { createHttpFs } from "../../../packages/frontend/src/git/httpFs";

const headBytes = new TextEncoder().encode("ref: refs/heads/main\n");

const fetcher: GitFetcher = async (path) => {
  if (path === ".git/HEAD") {
    return { bytes: headBytes, status: 200, byteLength: headBytes.length, cacheHit: false, fromRange: false };
  }
  return { bytes: undefined, status: 404, byteLength: 0, cacheHit: false, fromRange: false };
};

describe("httpFs", () => {
  it("readFile returns bytes for an existing path", async () => {
    const fs = createHttpFs(fetcher);
    const data = (await fs.promises.readFile(".git/HEAD")) as Uint8Array;
    expect(new TextDecoder().decode(data)).toBe("ref: refs/heads/main\n");
  });

  it("readFile honors a utf8 encoding option", async () => {
    const fs = createHttpFs(fetcher);
    const text = await fs.promises.readFile(".git/HEAD", { encoding: "utf8" });
    expect(text).toBe("ref: refs/heads/main\n");
  });

  it("readFile throws ENOENT for a missing path", async () => {
    const fs = createHttpFs(fetcher);
    await expect(fs.promises.readFile(".git/refs/heads/nope")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("write operations reject with EROFS", async () => {
    const fs = createHttpFs(fetcher);
    await expect(fs.promises.writeFile(".git/x", new Uint8Array())).rejects.toMatchObject({
      code: "EROFS",
    });
    await expect(fs.promises.unlink(".git/x")).rejects.toMatchObject({ code: "EROFS" });
    await expect(fs.promises.mkdir(".git/x")).rejects.toMatchObject({ code: "EROFS" });
  });

  it("readdir of objects/pack returns [] (minimal; synthesized later)", async () => {
    const fs = createHttpFs(fetcher);
    expect(await fs.promises.readdir(".git/objects/pack")).toEqual([]);
  });
});
