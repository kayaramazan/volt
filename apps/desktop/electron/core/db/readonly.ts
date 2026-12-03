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
/** F8-04: raised instead when the cause is the plan (contains READ_ONLY_ERROR,
 *  so every existing `isReadOnlyError` check still matches). */
export const PLAN_READ_ONLY_ERROR = 'WORKSPACE_READ_ONLY_PLAN';
/** Marker the migration looks for to tell current triggers from older ones. */
const TRIGGER_MARKER = PLAN_READ_ONLY_ERROR;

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

function triggerName(table: string, event: 'INSERT' | 'UPDATE'): string {
  return `trg_readonly_${table}_${event.toLowerCase()}`;
}

// F8-04: a workspace is read-only for a viewer, or when its plan lapsed
// (`plan_read_only`, from the server's `readOnly: 'plan'`). The cause picks
// the message (viewer first), so main maps it to the right wording.
function triggerSql(table: string, event: 'INSERT' | 'UPDATE'): string {
  return `CREATE TRIGGER IF NOT EXISTS ${triggerName(table, event)}
    BEFORE ${event} ON ${table}
    WHEN NEW.dirty = 1 AND (SELECT role = 'VIEWER' OR plan_read_only = 1 FROM workspaces WHERE id = NEW.workspace_id)
    BEGIN
      SELECT RAISE(ABORT, '${READ_ONLY_ERROR}') WHERE (SELECT role FROM workspaces WHERE id = NEW.workspace_id) = 'VIEWER';
      SELECT RAISE(ABORT, '${PLAN_READ_ONLY_ERROR}');
    END;`;
}

/**
 * Local migration: `workspaces.role` (default OWNER; local-only workspaces
 * stay OWNER), `workspaces.plan_read_only` (F8-04, default 0) plus two
 * read-only triggers per READ_ONLY_TABLES entry (the tables must exist
 * already). Idempotent and rerunnable: it runs in one transaction, and a
 * trigger whose SQL is not the current one (no plan-specific message: an F1
 * trigger, an earlier F8 one, or a run cut short) is dropped and recreated,
 * decided from `sqlite_master` rather than from the column.
 * Down: DROP TRIGGER trg_readonly_* (the columns can stay).
 */
export function migrateWorkspaceRole(db: ReadOnlyDb): void {
  db.exec('BEGIN');
  try {
    const cols = db.prepare(`PRAGMA table_info('workspaces')`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'role')) {
      db.exec(`ALTER TABLE workspaces ADD COLUMN role TEXT NOT NULL DEFAULT 'OWNER'`);
    }
    if (!cols.some((c) => c.name === 'plan_read_only')) {
      db.exec(`ALTER TABLE workspaces ADD COLUMN plan_read_only INTEGER NOT NULL DEFAULT 0`);
    }
    const stale = new Set(
      (
        db
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_readonly_%' AND sql NOT LIKE '%${TRIGGER_MARKER}%'`)
          .all() as Array<{ name: string }>
      ).map((r) => r.name),
    );
    for (const table of READ_ONLY_TABLES) {
      for (const event of ['INSERT', 'UPDATE'] as const) {
        if (stale.has(triggerName(table, event))) db.exec(`DROP TRIGGER IF EXISTS ${triggerName(table, event)}`);
        db.exec(triggerSql(table, event));
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** True for an error raised by the read-only triggers (or mapped from one). */
export function isReadOnlyError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes(READ_ONLY_ERROR);
}

/** True when the trigger refused the write because of the plan (F8-04). */
export function isPlanReadOnlyError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  // An error already mapped to text (e.g. an import's errorMessage rethrown by
  // an MCP tool) keeps its cause through the plan wording.
  return msg.includes(PLAN_READ_ONLY_ERROR) || msg.includes(PLAN_READ_ONLY_MESSAGE) || (err as { plan?: unknown }).plan === true;
}

export const VIEWER_READ_ONLY_MESSAGE = 'View-only workspace. Ask a team editor to make changes.';
export const PLAN_READ_ONLY_MESSAGE = 'This workspace is read-only because of your plan.';

/** Typed error surfaced through IPC / MCP when a write is refused: viewer
 *  wording by default, plan wording (F8-04) with `plan`. */
export class WorkspaceReadOnlyError extends Error {
  readonly code = READ_ONLY_ERROR;
  readonly plan: boolean;
  constructor(plan = false) {
    super(`${READ_ONLY_ERROR}: ${plan ? PLAN_READ_ONLY_MESSAGE : VIEWER_READ_ONLY_MESSAGE}`);
    this.name = 'WorkspaceReadOnlyError';
    this.plan = plan;
  }
}

/** Map a trigger (or already mapped) read-only error to the typed error with
 *  the wording for its cause. */
export function readOnlyErrorFrom(err: unknown): WorkspaceReadOnlyError {
  return new WorkspaceReadOnlyError(isPlanReadOnlyError(err));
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
