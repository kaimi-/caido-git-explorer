// Stub for the Caido-runtime virtual `sqlite` module. cache.ts imports only the
// `Database` TYPE from it (elided at runtime), but vite still resolves the path
// during transform. Tests pass a real driver (test/fixtures/sqlite.ts) in its
// place, so this declaration never runs.
export type Parameter = null | number | bigint | string | Uint8Array;
export type Result = { changes: number; lastInsertRowid: number };

export declare class Statement {
  all<T extends object = object>(...params: Parameter[]): Promise<T[]>;
  get<T extends object = object>(...params: Parameter[]): Promise<T | undefined>;
  run(...params: Parameter[]): Promise<Result>;
}

export declare class Database {
  exec(sql: string): Promise<void>;
  prepare(sql: string): Promise<Statement>;
}
