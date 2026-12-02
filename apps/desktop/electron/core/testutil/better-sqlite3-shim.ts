// Test support only: a minimal better-sqlite3 look-alike on Node's built-in
// node:sqlite, so the real queries.ts / connection.ts (drizzle + inline
// migrations) run under vitest (better-sqlite3 itself is built for Electron's
// ABI). Covers exactly what the app and drizzle's better-sqlite3 driver call.
type Builtin = <T>(id: string) => T;
const builtin = (process as unknown as { getBuiltinModule: Builtin }).getBuiltinModule;

interface NodeStmt {
  run(...p: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...p: unknown[]): unknown;
  all(...p: unknown[]): unknown[];
  iterate(...p: unknown[]): IterableIterator<unknown>;
  setReturnArrays(on: boolean): void;
}
interface NodeDb {
  exec(sql: string): void;
  prepare(sql: string): NodeStmt;
  close(): void;
  function(name: string, opts: unknown, fn: unknown): void;
  isTransaction?: boolean;
}
const { DatabaseSync } = builtin<{ DatabaseSync: new (file: string) => NodeDb }>('node:sqlite');

const norm = (p: unknown[]) => p.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v === undefined ? null : v));

class Statement {
  constructor(private s: NodeStmt) {}
  raw(on = true) {
    this.s.setReturnArrays(on);
    return this;
  }
  run(...p: unknown[]) {
    const r = this.s.run(...norm(p));
    return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid };
  }
  get(...p: unknown[]) {
    return this.s.get(...norm(p));
  }
  all(...p: unknown[]) {
    return this.s.all(...norm(p));
  }
  iterate(...p: unknown[]) {
    return this.s.iterate(...norm(p));
  }
}

export default class Database {
  private db: NodeDb;
  private depth = 0;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
  }
  get inTransaction() {
    return this.depth > 0;
  }
  prepare(sql: string) {
    return new Statement(this.db.prepare(sql));
  }
  exec(sql: string) {
    this.db.exec(sql);
    return this;
  }
  pragma(s: string) {
    return this.db.prepare(`PRAGMA ${s}`).all();
  }
  function(name: string, a: unknown, b?: unknown) {
    const fn = (typeof a === 'function' ? a : b) as (...x: unknown[]) => unknown;
    const opts = typeof a === 'function' ? {} : a;
    this.db.function(name, opts, fn);
    return this;
  }
  close() {
    this.db.close();
  }
  transaction<F extends (...a: never[]) => unknown>(fn: F) {
    const run = (begin: string) =>
      ((...args: never[]) => {
        const nested = this.depth > 0;
        const sp = `sp_${this.depth}`;
        this.db.exec(nested ? `SAVEPOINT ${sp}` : begin);
        this.depth += 1;
        try {
          const out = fn(...args);
          this.depth -= 1;
          this.db.exec(nested ? `RELEASE ${sp}` : 'COMMIT');
          return out;
        } catch (e) {
          this.depth -= 1;
          this.db.exec(nested ? `ROLLBACK TO ${sp}; RELEASE ${sp}` : 'ROLLBACK');
          throw e;
        }
      }) as F;
    const t = run('BEGIN') as F & { deferred: F; immediate: F; exclusive: F };
    t.deferred = run('BEGIN');
    t.immediate = run('BEGIN IMMEDIATE');
    t.exclusive = run('BEGIN EXCLUSIVE');
    return t;
  }
}
