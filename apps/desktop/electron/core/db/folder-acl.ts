// F6-02 local side of folder permissions (docs/decisions/F6.md): the
// `collections.editors` column, its one-off backfill and the version gate.
// No electron import: runs on node:sqlite in unit tests. No timer, no listener.

import { FOLDER_ACL_MIN_SERVER } from '@volt/shared';

import { invalidateMockRoutes } from './mocks-sync';
import { encodeEditors } from '../../../src/lib/folder-acl';

/** app_state key the sync engine keeps the backend's protocol version in. */
export const SERVER_VERSION_STATE_KEY = 'sync.serverVersion';

/** Backfill entry in `sync.backfill.<workspaceId>`: editors of rows pulled before this build. */
export const EDITORS_BACKFILL_ENTRY = 'editors';

interface Db {
  exec(sql: string): unknown;
  prepare(sql: string): { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown };
}

/** Nullable TEXT column, idempotent, no backfill here (the pull fills it). */
export function migrateFolderEditors(db: Db): void {
  const cols = db.prepare(`PRAGMA table_info('collections')`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'editors')) db.exec(`ALTER TABLE collections ADD COLUMN editors TEXT`);
}

/** Stored backend version (null/garbage = 1): `editors` count only from v4 on. */
export function folderAclHonoured(storedVersion: string | null): boolean {
  const v = Number(storedVersion);
  return Number.isInteger(v) && v >= FOLDER_ACL_MIN_SERVER;
}

/**
 * First sight of a v4 backend: rows pulled before this build never carried
 * `editors`. Applies the value of each pulled collection (and only that
 * column; the row's content and dirty state are untouched) in one transaction.
 */
export function applyEditorsBackfill(
  db: Db,
  workspaceId: string,
  changes: ReadonlyArray<{ op: string; table: string; rowId: string; data?: Record<string, unknown> }>,
): number {
  let n = 0;
  db.exec('BEGIN');
  try {
    const stmt = db.prepare(`UPDATE collections SET editors = ? WHERE id = ? AND workspace_id = ?`);
    for (const c of changes) {
      if (c.table !== 'collection' || c.op !== 'upsert') continue;
      stmt.run(encodeEditors(c.data?.editors), c.rowId, workspaceId);
      n++;
    }
    db.exec('COMMIT');
    invalidateMockRoutes(); // collections were written
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return n;
}
