// F1-02: viewer read-only mode (docs/decisions/F1.md, "F1-02 contract").
//
// The single choke point is a pair of SQLite triggers per syncable table
// (`trg_readonly_<table>_insert/_update`): any write that would create a
// syncable change (dirty = 1) in a workspace whose local role is VIEWER is
// aborted with WORKSPACE_READ_ONLY. Every write path (IPC handlers, MCP tools,
// imports, soft deletes, duplicates) sets dirty = 1, so all of them are covered
// without touching the callers. Pulls and discard (dirty = 0), hard deletes,
// history and local-only tables still write.
//
// Kept free of Electron/better-sqlite3 imports so tests can run it against
// Node's built-in SQLite.

export const READ_ONLY_ERROR = 'WORKSPACE_READ_ONLY';

/**
 * Tables whose dirty rows are pushed to the team: the legacy three plus the
 * local table of every sync registry descriptor (F3-00, sync/registry.ts;
 * registry.test.ts checks the two lists agree). Listed here rather than
 * imported, so this module stays free of an import cycle.
 */
export const READ_ONLY_TABLES = [
  'collections',
  'api_requests',
  'environments',
  'workspace_globals',
  'chain_boards',
] as const;

export type WorkspaceRoleValue = 'OWNER' | 'EDITOR' | 'VIEWER';

/** Minimal surface shared by better-sqlite3 and node:sqlite. */
export interface ReadOnlyDb {
  exec(sql: string): unknown;
  prepare(sql: string): {
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): unknown;
  };
}

function triggerSql(table: string, event: 'INSERT' | 'UPDATE'): string {
  const name = `trg_readonly_${table}_${event.toLowerCase()}`;
  return `CREATE TRIGGER IF NOT EXISTS ${name}
    BEFORE ${event} ON ${table}
    WHEN NEW.dirty = 1 AND (SELECT role FROM workspaces WHERE id = NEW.workspace_id) = 'VIEWER'
    BEGIN SELECT RAISE(ABORT, '${READ_ONLY_ERROR}'); END;`;
}

/**
 * Local migration: `workspaces.role` (default OWNER; local-only workspaces
 * stay OWNER) plus two read-only triggers per READ_ONLY_TABLES entry (the
 * tables must exist already). Idempotent.
 * Down: DROP TRIGGER trg_readonly_* (the column can stay).
 */
export function migrateWorkspaceRole(db: ReadOnlyDb): void {
  const cols = db.prepare(`PRAGMA table_info('workspaces')`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'role')) {
    db.exec(`ALTER TABLE workspaces ADD COLUMN role TEXT NOT NULL DEFAULT 'OWNER'`);
  }
  for (const table of READ_ONLY_TABLES) {
    db.exec(triggerSql(table, 'INSERT'));
    db.exec(triggerSql(table, 'UPDATE'));
  }
}

/** True for an error raised by the read-only triggers (or mapped from one). */
export function isReadOnlyError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes(READ_ONLY_ERROR);
}

/** Typed error surfaced through IPC / MCP when a viewer tries to write. */
export class WorkspaceReadOnlyError extends Error {
  readonly code = READ_ONLY_ERROR;
  constructor() {
    super(`${READ_ONLY_ERROR}: View-only workspace. Ask a team editor to make changes.`);
    this.name = 'WorkspaceReadOnlyError';
  }
}

/** Run a write that a viewer is allowed to skip (script env writes on send). */
export function ignoreReadOnly<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch (err) {
    if (isReadOnlyError(err)) return undefined;
    throw err;
  }
}

/** Server role -> stored role. Personal workspaces (null) are OWNER. */
export function normalizeRole(role: string | null | undefined): WorkspaceRoleValue | undefined {
  if (role === undefined) return undefined; // old backend: keep the stored value
  if (role === 'VIEWER' || role === 'EDITOR' || role === 'OWNER') return role;
  return 'OWNER';
}

/**
 * "Discard local changes" for a workspace (the caller holds the workspace
 * lock and pulls with since=0 afterwards):
 *   - rows created locally and never synced (remote_revision = '0') are
 *     hard-deleted;
 *   - every other dirty row gets dirty = 0 (the pull restores server state);
 *   - the workspace goes back to remote_revision '0', dirty = 0.
 * One transaction. Returns the number of rows touched.
 */
export function discardLocalChangesTx(db: ReadOnlyDb, workspaceId: string): number {
  let touched = 0;
  db.exec('BEGIN');
  try {
    for (const table of READ_ONLY_TABLES) {
      const del = db
        .prepare(`DELETE FROM ${table} WHERE workspace_id = ? AND dirty = 1 AND remote_revision = '0'`)
        .run(workspaceId) as { changes?: number | bigint };
      const upd = db
        .prepare(`UPDATE ${table} SET dirty = 0 WHERE workspace_id = ? AND dirty = 1`)
        .run(workspaceId) as { changes?: number | bigint };
      touched += Number(del.changes ?? 0) + Number(upd.changes ?? 0);
    }
    db.prepare(`UPDATE workspaces SET dirty = 0, remote_revision = '0' WHERE id = ?`).run(workspaceId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return touched;
}
