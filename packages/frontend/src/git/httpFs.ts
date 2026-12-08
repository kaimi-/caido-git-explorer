/**
 * Read-only virtual filesystem that satisfies the isomorphic-git `fs` contract
 * by turning every `.git/...` read into a lazy fetch through a `GitFetcher`.
 *
 * Load-bearing behaviors:
 * - A missing path (null body / 404) throws an error with `code === "ENOENT"`.
 *   isomorphic-git probes many non-existent ref paths and relies on ENOENT to
 *   fall through (loose ref -> packed-refs, loose object -> packfile).
 * - Write operations reject with `EROFS` (we never mutate the remote).
 * - `readdir` is minimal here; full synthesis of `objects/pack` and `refs/*`
 *   from `objects/info/packs` / `info/refs` lands in a later task.
 */
import type { GitFetcher } from "./fetcher";

/** An Error carrying a Node-style `code` (e.g. ENOENT, EROFS). */
export type ErrnoError = Error & { code: string };

function fsError(code: string, message: string): ErrnoError {
  const err = new Error(`${code}: ${message}`) as ErrnoError;
  err.code = code;
  return err;
}

export type HttpFsStats = {
  type: "file" | "dir";
  mode: number;
  size: number;
  ino: number;
  mtimeMs: number;
  ctimeMs: number;
  uid: number;
  gid: number;
  dev: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
};

export type HttpFsOptions = {
  /** Directory listings to synthesize, keyed by path (e.g. refs/*, objects/pack). */
  syntheticDirs?: Record<string, string[]>;
  /** Lazy directory discovery (from info/refs, packed-refs, info/packs). Returns
   * a listing, or undefined when the path is not one it synthesizes. */
  discover?: (path: string) => Promise<string[] | undefined>;
};

export type PromiseFs = {
  promises: {
    readFile(
      path: string,
      opts?: { encoding?: string } | string,
    ): Promise<Uint8Array | string>;
    writeFile(path: string, data: unknown): Promise<void>;
    unlink(path: string): Promise<void>;
    readdir(path: string): Promise<string[]>;
    mkdir(path: string): Promise<void>;
    rmdir(path: string): Promise<void>;
    stat(path: string): Promise<HttpFsStats>;
    lstat(path: string): Promise<HttpFsStats>;
    readlink(path: string): Promise<string>;
    symlink(target: string, path: string): Promise<void>;
  };
};

function fileStats(size: number): HttpFsStats {
  return {
    type: "file",
    mode: 0o100644,
    size,
    ino: 0,
    mtimeMs: 0,
    ctimeMs: 0,
    uid: 0,
    gid: 0,
    dev: 0,
    isFile: () => true,
    isDirectory: () => false,
    isSymbolicLink: () => false,
  };
}

function normalize(path: string): string {
  return path.replace(/^\.\//, "");
}

export function createHttpFs(
  fetcher: GitFetcher,
  options: HttpFsOptions = {},
): PromiseFs {
  const readFile = async (
    path: string,
    opts?: { encoding?: string } | string,
  ): Promise<Uint8Array | string> => {
    const result = await fetcher(normalize(path));
    if (!result.bytes) {
      throw fsError("ENOENT", `no such file or directory: ${path}`);
    }
    const encoding = typeof opts === "string" ? opts : opts?.encoding;
    if (encoding !== undefined && encoding !== "")
      return new TextDecoder().decode(result.bytes);
    return result.bytes;
  };

  const readdir = async (path: string): Promise<string[]> => {
    const key = normalize(path);
    if (options.syntheticDirs && key in options.syntheticDirs) {
      return options.syntheticDirs[key]!;
    }
    if (options.discover) {
      const listing = await options.discover(key);
      if (listing) return listing;
    }
    // Minimal default: the pack directory is empty unless synthesized. Any
    // other directory read reports ENOENT so isomorphic-git falls back.
    if (key.endsWith("objects/pack")) return [];
    throw fsError("ENOENT", `no such directory: ${path}`);
  };

  const dirStats = (): HttpFsStats => ({
    ...fileStats(0),
    type: "dir",
    mode: 0o040755,
    isFile: () => false,
    isDirectory: () => true,
  });

  const stat = async (path: string): Promise<HttpFsStats> => {
    const key = normalize(path);
    // The gitdir root is always a directory. isomorphic-git stats it on every
    // public call (discoverGitdir); answer synthetically so it costs no fetch.
    if (key === ".git" || key === "") return dirStats();
    if (options.syntheticDirs && key in options.syntheticDirs) {
      return dirStats();
    }
    const result = await fetcher(key);
    if (!result.bytes) {
      throw fsError("ENOENT", `no such file or directory: ${path}`);
    }
    return fileStats(result.byteLength);
  };

  const rejectRo = (): Promise<never> =>
    Promise.reject(fsError("EROFS", "read-only filesystem"));

  // No symlinks exist in the working trees we browse; lstat reports regular
  // files, so isomorphic-git never follows a link. readlink is defensive.
  const readlink = (path: string): Promise<string> =>
    Promise.reject(fsError("ENOENT", `not a symlink: ${path}`));

  return {
    promises: {
      readFile,
      readdir,
      stat,
      lstat: stat,
      writeFile: rejectRo,
      unlink: rejectRo,
      mkdir: rejectRo,
      rmdir: rejectRo,
      readlink,
      symlink: rejectRo,
    },
  };
}
