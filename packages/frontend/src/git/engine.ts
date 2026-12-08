/**
 * Thin wrappers over isomorphic-git, bound to the read-only virtual filesystem.
 * The engine only ever reads `.git/`; every read is one lazy fetch through the
 * injected `GitFetcher`. A shared in-memory `cache` avoids re-reading the same
 * object within a session.
 */
import {
  currentBranch,
  log,
  readBlob,
  readCommit,
  readTag,
  readTree,
  resolveRef,
} from "isomorphic-git";

import { bootstrapRefs, synthesizeReaddir } from "./discovery";
import type { GitFetcher } from "./fetcher";
import { parseGitIndex } from "./gitIndex";
import { createHttpFs } from "./httpFs";
import { createObjectSource, type ObjectSourceCfg } from "./objectSource";
import { parseReflog, type ReflogEntry } from "./reflog";

export type ObjectFormat = "sha1" | "sha256" | "unknown";

export type PersonStamp = {
  name: string;
  email: string;
  timestamp: number;
  timezoneOffset: number;
};

export type ConnectInfo = {
  headRef: string | undefined;
  headOid: string | undefined;
  objectFormat: ObjectFormat;
};

export type CommitInfo = {
  oid: string;
  tree: string;
  parents: string[];
  author: PersonStamp;
  committer: PersonStamp;
  message: string;
};

export type TreeEntry = {
  mode: string;
  path: string;
  oid: string;
  type: "blob" | "tree" | "commit";
};

export type RefList = {
  branches: string[];
  tags: string[];
  head: string | undefined;
};

export type IndexEntry = { path: string; oid: string; mode: string };

export type Engine = {
  connect(): Promise<ConnectInfo>;
  listRefs(): Promise<RefList>;
  resolveRef(ref: string): Promise<string>;
  readCommit(oid: string): Promise<CommitInfo>;
  /** Read an annotated tag object: the oid it points at and that target's type. */
  readTag(oid: string): Promise<{ object: string; type: string }>;
  /** Walk commit history from `ref`, newest first, stopping after `depth`. */
  log(ref: string, depth: number): Promise<CommitInfo[]>;
  /** Commits (newest first, up to `depth`) in which `filepath` changed. */
  fileHistory(
    ref: string,
    filepath: string,
    depth: number,
  ): Promise<CommitInfo[]>;
  /** Read a raw `.git`-relative metadata file (e.g. `.git/config`). */
  readGitFile(
    path: string,
  ): Promise<{ bytes: Uint8Array | undefined; status: number }>;
  /** Parse a reflog file (e.g. `logs/HEAD`); empty when absent. */
  readReflog(logPath: string): Promise<ReflogEntry[]>;
  /** Read the staged files from `.git/index` (path + blob oid). Used to
   * reconstruct a working tree when no commit/tree is resolvable. */
  readIndexEntries(): Promise<IndexEntry[]>;
  readTree(oid: string, filepath?: string): Promise<TreeEntry[]>;
  readBlob(oid: string, filepath?: string): Promise<Uint8Array>;
};

// The exact `fs` client type isomorphic-git expects, derived from its own API.
type IsoFs = Parameters<typeof resolveRef>[0]["fs"];

export function createEngine(
  fetcher: GitFetcher,
  cfg: ObjectSourceCfg = {},
): Engine {
  // The object source mounts onto the virtual FS so isomorphic-git reads packed
  // objects as synthetic loose objects (ranged reads, never a whole-pack GET).
  const httpFs = createHttpFs(fetcher, {
    discover: (path) => synthesizeReaddir(fetcher, path),
  });
  const objectSource = createObjectSource(fetcher, cfg);
  objectSource.mountInto(httpFs);
  const fs = httpFs as unknown as IsoFs;
  const gitdir = ".git";
  const cache: Record<string, unknown> = {};

  async function detectObjectFormat(): Promise<ObjectFormat> {
    try {
      const httpFs = createHttpFs(fetcher);
      const cfg = (await httpFs.promises.readFile(".git/config", {
        encoding: "utf8",
      })) as string;
      return /objectformat\s*=\s*sha256/i.test(cfg) ? "sha256" : "sha1";
    } catch {
      return "sha1";
    }
  }

  return {
    async connect() {
      const objectFormat = await detectObjectFormat();
      let headRef: string | undefined;
      try {
        headRef =
          (await currentBranch({ fs, gitdir, fullname: true })) ?? undefined;
      } catch {
        headRef = undefined;
      }
      let headOid: string | undefined;
      try {
        headOid = await resolveRef({ fs, gitdir, ref: "HEAD" });
      } catch {
        headOid = undefined;
      }
      return { headRef, headOid, objectFormat };
    },

    async listRefs() {
      let head: string | undefined;
      try {
        head =
          (await currentBranch({ fs, gitdir, fullname: true })) ?? undefined;
      } catch {
        head = undefined;
      }
      // Parse the server-info advertisement when present. Deeper discovery
      // (packed-refs, probing a path list, synthesized readdir) arrives in
      // Phase 8; here a missing info/refs simply yields the HEAD branch.
      const branches = new Set<string>();
      const tags = new Set<string>();
      try {
        const info = (await createHttpFs(fetcher).promises.readFile(
          ".git/info/refs",
          {
            encoding: "utf8",
          },
        )) as string;
        for (const line of info.split("\n")) {
          const tab = line.indexOf("\t");
          if (tab < 0) continue;
          const ref = line.slice(tab + 1).trim();
          if (ref.endsWith("^{}")) continue; // peeled tag target
          if (ref.startsWith("refs/heads/"))
            branches.add(ref.slice("refs/heads/".length));
          else if (ref.startsWith("refs/tags/"))
            tags.add(ref.slice("refs/tags/".length));
        }
      } catch {
        /* no info/refs — rely on HEAD */
      }
      if (head?.startsWith("refs/heads/") === true)
        branches.add(head.slice("refs/heads/".length));

      // Fallback: no info/refs (or it listed nothing) → probe known ref paths
      // (git-dumper's list) so a repo without a listing is still browseable.
      if (branches.size === 0 && tags.size === 0) {
        try {
          for (const r of await bootstrapRefs(fetcher)) {
            if (r.name.startsWith("refs/heads/"))
              branches.add(r.name.slice("refs/heads/".length));
            else if (r.name.startsWith("refs/tags/"))
              tags.add(r.name.slice("refs/tags/".length));
          }
        } catch {
          /* probing is best-effort */
        }
      }
      return {
        branches: [...branches].sort(),
        tags: [...tags].sort(),
        head,
      };
    },

    resolveRef: (ref) => resolveRef({ fs, gitdir, ref }),

    async readCommit(oid) {
      const { commit } = await readCommit({ fs, gitdir, oid, cache });
      return {
        oid,
        tree: commit.tree,
        parents: commit.parent,
        author: commit.author,
        committer: commit.committer,
        message: commit.message,
      };
    },

    async readTag(oid) {
      const { tag } = await readTag({ fs, gitdir, oid, cache });
      return { object: tag.object, type: tag.type };
    },

    async log(ref, depth) {
      // isomorphic-git stops after `depth` commits — a bounded, lazy walk that
      // reads only the commit objects it returns (no trees/blobs).
      const entries = await log({ fs, gitdir, ref, depth, cache });
      return entries.map(({ oid, commit }) => ({
        oid,
        tree: commit.tree,
        parents: commit.parent,
        author: commit.author,
        committer: commit.committer,
        message: commit.message,
      }));
    },

    async fileHistory(ref, filepath, depth) {
      // isomorphic-git returns only commits where `filepath` changed. It reads
      // commit objects and the trees along that one path (never blobs, never a
      // recursive tree walk) — bounded by `depth`.
      const entries = await log({
        fs,
        gitdir,
        ref,
        filepath,
        depth,
        force: true,
        cache,
      });
      return entries.map(({ oid, commit }) => ({
        oid,
        tree: commit.tree,
        parents: commit.parent,
        author: commit.author,
        committer: commit.committer,
        message: commit.message,
      }));
    },

    async readGitFile(path) {
      const r = await fetcher(path);
      return { bytes: r.bytes, status: r.status };
    },

    async readReflog(logPath) {
      const r = await fetcher(`.git/${logPath}`);
      if (!r.bytes) return [];
      return parseReflog(new TextDecoder().decode(r.bytes));
    },

    async readIndexEntries() {
      // One lazy fetch of `.git/index`, parsed directly (no walker).
      const r = await fetcher(".git/index");
      if (!r.bytes) return [];
      return parseGitIndex(r.bytes);
    },

    async readTree(oid, filepath) {
      const args =
        filepath !== undefined && filepath !== ""
          ? { fs, gitdir, oid, filepath, cache }
          : { fs, gitdir, oid, cache };
      const { tree } = await readTree(args);
      return tree.map((e) => ({
        mode: e.mode,
        path: e.path,
        oid: e.oid,
        type: e.type,
      }));
    },

    async readBlob(oid, filepath) {
      const args =
        filepath !== undefined && filepath !== ""
          ? { fs, gitdir, oid, filepath, cache }
          : { fs, gitdir, oid, cache };
      const { blob } = await readBlob(args);
      return blob;
    },
  };
}
