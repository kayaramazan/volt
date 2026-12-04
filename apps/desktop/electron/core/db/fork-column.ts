// F6b local side of fork links: the `collections.fork_id` column (set on the
// root collection of a fork by the pull) and its migration. No electron
// import: runs on node:sqlite in unit tests. No timer, no listener.

interface Db {
  exec(sql: string): unknown;
  prepare(sql: string): { all(...p: unknown[]): unknown[] };
}

/** Nullable TEXT column, idempotent, no backfill (the pull fills it). */
export function migrateForkId(db: Db): void {
  const cols = db.prepare(`PRAGMA table_info('collections')`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'fork_id')) db.exec(`ALTER TABLE collections ADD COLUMN fork_id TEXT`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A pulled `forkId`: a UUID string, else null (anything odd = not a fork). */
export function parseForkId(raw: unknown): string | null {
  return typeof raw === 'string' && UUID.test(raw) ? raw : null;
}
