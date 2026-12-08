/**
 * Object cache: SQLite holds metadata (repo, key, type, size, last-used), and
 * the bytes live inline as a BLOB when small or as a file under the plugin's
 * data directory when large (`inlineThreshold`). Entries are keyed by
 * (repoId, key) — repoId already folds in the origin and auth hash (see
 * `auth.ts`), so two targets or two credential sets never share bytes.
 *
 * Eviction is global LRU by a monotonic logical clock: once stored bytes exceed
 * `maxCacheBytes`, the least-recently-used entries (and their files) are dropped
 * until back under the cap. `clear(repoId)` drops one repo; `clear()` drops all.
 *
 * The SQLite handle is Caido's async `sqlite` Database (exec/prepare →
 * all/get/run). File writes use the synchronous llrt `fs` (no `existsSync`:
 * reads/removes are guarded with try/catch).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

import type { Database } from "sqlite";

export type CacheCfg = {
  inlineThreshold: number;
  maxCacheBytes: number;
};

/**
 * SQLite hands NULL columns back as `null`, so the nullable columns are read as
 * `unknown` and narrowed with `blobOf` / `fileOf` instead of trusting a type.
 */
type Row = {
  repo_id: string;
  key: string;
  type: string;
  size: number;
  inline: unknown;
  file: unknown;
  last_used: number;
};

/** An `inline` column as bytes, or undefined when it is NULL. */
function blobOf(v: unknown): Uint8Array | undefined {
  if (v === null || v === undefined) return undefined;
  return new Uint8Array(v as ArrayLike<number>);
}

/** A `file` column as a filename, or undefined when it is NULL or empty. */
function fileOf(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** The object cache's interface (see the module comment). */
export type Cache = {
  get: (repoId: string, key: string) => Promise<Uint8Array | undefined>;
  put: (
    repoId: string,
    key: string,
    bytes: Uint8Array,
    type: string,
  ) => Promise<void>;
  stats: (
    repoId: string,
  ) => Promise<{ count: number; bytes: number; maxBytes: number }>;
  clear: (repoId?: string) => Promise<void>;
};

/** Safe, collision-resistant flat filename for a (repoId, key): 64-bit FNV-1a hex. */
function fileNameFor(repoId: string, key: string): string {
  const s = `${repoId}\u0000${key}`;
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return `${h.toString(16).padStart(16, "0")}.bin`;
}

export function createCache(
  db: Database,
  dataDir: string,
  cfg: CacheCfg,
): Cache {
  let schema: Promise<void> | undefined;
  const ensure = (): Promise<void> =>
    (schema ??= db.exec(
      `CREATE TABLE IF NOT EXISTS cache_objects (
         repo_id   TEXT NOT NULL,
         key       TEXT NOT NULL,
         type      TEXT NOT NULL,
         size      INTEGER NOT NULL,
         inline    BLOB,
         file      TEXT,
         last_used INTEGER NOT NULL,
         PRIMARY KEY (repo_id, key)
       )`,
    ));

  // Monotonic logical clock: strictly increasing, seeded by the wall clock so
  // ordering survives a restart. Guarantees a deterministic LRU victim even
  // when many puts/gets land in the same millisecond.
  let lastTick = 0;
  const tick = (): number => {
    const t = Date.now();
    lastTick = t > lastTick ? t : lastTick + 1;
    return lastTick;
  };

  function removeFile(file: string | undefined): void {
    if (file === undefined) return;
    try {
      rmSync(join(dataDir, file), { force: true });
    } catch {
      /* already gone */
    }
  }

  async function totalBytes(): Promise<number> {
    const row = await (
      await db.prepare(
        `SELECT COALESCE(SUM(size), 0) AS bytes FROM cache_objects`,
      )
    ).get<{ bytes: number }>();
    return Number(row?.bytes ?? 0);
  }

  async function evictIfNeeded(): Promise<void> {
    while ((await totalBytes()) > cfg.maxCacheBytes) {
      const victim = await (
        await db.prepare(
          `SELECT repo_id, key, file FROM cache_objects ORDER BY last_used ASC LIMIT 1`,
        )
      ).get<Pick<Row, "repo_id" | "key" | "file">>();
      if (!victim) break;
      removeFile(fileOf(victim.file));
      await (
        await db.prepare(
          `DELETE FROM cache_objects WHERE repo_id = ? AND key = ?`,
        )
      ).run(victim.repo_id, victim.key);
    }
  }

  async function put(
    repoId: string,
    key: string,
    bytes: Uint8Array,
    type: string,
  ): Promise<void> {
    await ensure();
    const size = bytes.length;
    let inline: Uint8Array | undefined;
    let file: string | undefined;
    if (size >= cfg.inlineThreshold) {
      file = fileNameFor(repoId, key);
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(join(dataDir, file), bytes);
    } else {
      inline = bytes;
    }
    // Replacing an entry that previously spilled to a different file would orphan
    // it; look first and clean up. (Same key -> same hashed filename, but a
    // small->large transition changes inline/file.)
    const prev = await (
      await db.prepare(
        `SELECT file FROM cache_objects WHERE repo_id = ? AND key = ?`,
      )
    ).get<{ file: unknown }>(repoId, key);
    const prevFile = fileOf(prev?.file);
    if (prevFile !== undefined && prevFile !== file) removeFile(prevFile);

    await (
      await db.prepare(
        `INSERT OR REPLACE INTO cache_objects
           (repo_id, key, type, size, inline, file, last_used)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
    ).run(repoId, key, type, size, inline ?? null, file ?? null, tick());
    await evictIfNeeded();
  }

  async function get(
    repoId: string,
    key: string,
  ): Promise<Uint8Array | undefined> {
    await ensure();
    const row = await (
      await db.prepare(
        `SELECT inline, file FROM cache_objects WHERE repo_id = ? AND key = ?`,
      )
    ).get<Pick<Row, "inline" | "file">>(repoId, key);
    if (!row) return undefined;
    await (
      await db.prepare(
        `UPDATE cache_objects SET last_used = ? WHERE repo_id = ? AND key = ?`,
      )
    ).run(tick(), repoId, key);
    const inline = blobOf(row.inline);
    if (inline) return inline;
    const file = fileOf(row.file);
    if (file !== undefined) {
      try {
        return new Uint8Array(readFileSync(join(dataDir, file)));
      } catch {
        return undefined; // file vanished; treat as a miss
      }
    }
    return undefined;
  }

  async function stats(
    repoId: string,
  ): Promise<{ count: number; bytes: number; maxBytes: number }> {
    await ensure();
    const row = await (
      await db.prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS bytes
           FROM cache_objects WHERE repo_id = ?`,
      )
    ).get<{ count: number; bytes: number }>(repoId);
    return {
      count: Number(row?.count ?? 0),
      bytes: Number(row?.bytes ?? 0),
      maxBytes: cfg.maxCacheBytes,
    };
  }

  async function clear(repoId?: string): Promise<void> {
    await ensure();
    const files =
      repoId !== undefined
        ? await (
            await db.prepare(
              `SELECT file FROM cache_objects WHERE repo_id = ? AND file IS NOT NULL`,
            )
          ).all<{ file: string }>(repoId)
        : await (
            await db.prepare(
              `SELECT file FROM cache_objects WHERE file IS NOT NULL`,
            )
          ).all<{ file: string }>();
    for (const f of files) removeFile(f.file);
    if (repoId !== undefined) {
      await (
        await db.prepare(`DELETE FROM cache_objects WHERE repo_id = ?`)
      ).run(repoId);
    } else {
      await db.exec(`DELETE FROM cache_objects`);
    }
  }

  return { get, put, stats, clear };
}
