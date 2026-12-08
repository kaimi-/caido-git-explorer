/**
 * A test driver presenting Node's synchronous `node:sqlite` through the same
 * async interface Caido's `sqlite` module exposes (exec / prepare →
 * all/get/run). Using real SQLite means the cache's SQL is genuinely exercised.
 *
 * Node test environment only; never bundled into the plugin.
 */
import { createRequire } from "node:module";

// Load node:sqlite via createRequire: vite's ESM interop mangles its named
// export, but a CommonJS require returns the real constructor.
const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");

type Params = (null | number | bigint | string | Uint8Array)[];

export function openTestDb() {
  const db = new DatabaseSync(":memory:");
  return {
    async exec(sql: string): Promise<void> {
      db.exec(sql);
    },
    async prepare(sql: string) {
      const stmt = db.prepare(sql);
      return {
        async all<T extends object = object>(...params: Params): Promise<T[]> {
          return stmt.all(...params) as T[];
        },
        async get<T extends object = object>(...params: Params): Promise<T | undefined> {
          return stmt.get(...params) as T | undefined;
        },
        async run(...params: Params): Promise<{ changes: number; lastInsertRowid: number }> {
          const r = stmt.run(...params);
          return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
        },
      };
    },
  };
}
