// Workspace lookups. Kept apart from db.ts (better-sqlite3) so they can be
// tested on node:sqlite against the desktop app's real DDL.
//
// `workspaces` has no deleted_at column: the app hard-deletes workspaces
// (child rows go with ON DELETE CASCADE), so every row is live.

export interface WorkspaceRow {
  id: string;
  name: string;
  activeEnvironmentId: string | null;
}

export interface WorkspacesDb {
  prepare(sql: string): { all(...params: unknown[]): unknown[] };
}

const COLUMNS = `id, name, active_environment_id AS activeEnvironmentId`;

export function queryWorkspaces(db: WorkspacesDb): WorkspaceRow[] {
  return db.prepare(`SELECT ${COLUMNS} FROM workspaces ORDER BY name`).all() as WorkspaceRow[];
}

export function queryWorkspaceByName(db: WorkspacesDb, name: string): WorkspaceRow | null {
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM workspaces WHERE LOWER(name) = LOWER(?) LIMIT 1`)
    .all(name) as WorkspaceRow[];
  return rows[0] ?? null;
}
