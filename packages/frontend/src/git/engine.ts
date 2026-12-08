/**
 * Thin wrappers over isomorphic-git, bound to the read-only virtual filesystem.
 * The engine only ever reads `.git/`; every read is one lazy fetch through the
 * injected `GitFetcher`. A shared in-memory `cache` avoids re-reading the same
 * object within a session.
 */
import {
  currentBranch,
  readBlob,
  readCommit,
  readTree,
  resolveRef,
} from "isomorphic-git";

import type { GitFetcher } from "./fetcher";
import { createHttpFs } from "./httpFs";

export type ObjectFormat = "sha1" | "sha256" | "unknown";

export type PersonStamp = {
  name: string;
  email: string;
  timestamp: number;
  timezoneOffset: number;
};

export type ConnectInfo = {
  headRef: string | null;
  headOid: string | null;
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

export type Engine = {
  connect(): Promise<ConnectInfo>;
  resolveRef(ref: string): Promise<string>;
  readCommit(oid: string): Promise<CommitInfo>;
  readTree(oid: string, filepath?: string): Promise<TreeEntry[]>;
  readBlob(oid: string, filepath?: string): Promise<Uint8Array>;
};

// The exact `fs` client type isomorphic-git expects, derived from its own API.
type IsoFs = Parameters<typeof resolveRef>[0]["fs"];

export function createEngine(fetcher: GitFetcher): Engine {
  const fs = createHttpFs(fetcher) as unknown as IsoFs;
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
      let headRef: string | null = null;
      try {
        headRef = (await currentBranch({ fs, gitdir, fullname: true })) ?? null;
      } catch {
        headRef = null;
      }
      let headOid: string | null = null;
      try {
        headOid = await resolveRef({ fs, gitdir, ref: "HEAD" });
      } catch {
        headOid = null;
      }
      return { headRef, headOid, objectFormat };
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

    async readTree(oid, filepath) {
      const args = filepath
        ? { fs, gitdir, oid, filepath, cache }
        : { fs, gitdir, oid, cache };
      const { tree } = await readTree(args);
      return tree.map((e) => ({
        mode: e.mode,
        path: e.path,
        oid: e.oid,
        type: e.type as "blob" | "tree" | "commit",
      }));
    },

    async readBlob(oid, filepath) {
      const args = filepath
        ? { fs, gitdir, oid, filepath, cache }
        : { fs, gitdir, oid, cache };
      const { blob } = await readBlob(args);
      return blob;
    },
  };
}
