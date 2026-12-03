// F3-03: mock definitions sync as the `mocks` field of the collection row
// (docs/decisions/F3.md, "F3-03"). This module holds the one-off merge of the
// mocks each device kept locally before mocks synced:
//
//   - `seedMocksPending` (first v3 pull of a workspace, before its changes are
//     applied): the ids of the workspace's collections whose local mocks are
//     not empty go to app_state `mocks.pending` (cloud, non-viewer only).
//   - `planPulledMocks` (every pulled collection upsert) and
//     `applyMocksBackfill` (one since=0 collection pull per workspace): for a
//     pending id the pulled mocks are unioned by mock id with the local ones
//     (incoming wins on the same id). The row becomes dirty only when the
//     union added something, and that merge never records a conflict.
//   - An id leaves `pending` when the union adds nothing, or when a push that
//     carried the row's mocks is acked (`ackMocksPending`), so a 409 race
//     merges again instead of overwriting.
//
// Kept free of Electron/better-sqlite3 imports so tests run it on node:sqlite.

import { CollectionMocks, MOCKS_TOO_LARGE, mocksCapError, type MockDefinition } from '@volt/shared';

import type { LocalSqlDb } from './variable-local';

/** app_state key: `{ [collectionId]: updated_at written by our merge | 0 }`. */
export const MOCKS_PENDING_KEY = 'mocks.pending';
/** Entry in `sync.backfill.<wsId>` once the workspace's mocks merge ran. */
export const MOCKS_BACKFILL_ENTRY = 'mocks';

/**
 * Pending collection ids. The value is the `updated_at` our merge wrote when
 * it marked the row dirty (0 when the row was already dirty with the user's
 * own edits): a later pull of a row whose only unpushed change is our merge
 * merges again without recording a conflict.
 */
export type MocksPending = Record<string, number>;

interface Row {
  workspace_id: string;
  mocks: string;
  dirty: number;
  updated_at: number;
  deleted_at: number | null;
}

export function readMocksPending(db: LocalSqlDb): MocksPending {
  const row = db.prepare(`SELECT value FROM app_state WHERE key = ?`).all(MOCKS_PENDING_KEY)[0] as
    | { value: string }
    | undefined;
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: MocksPending = {};
    for (const [k, v] of Object.entries(parsed)) out[k] = typeof v === 'number' ? v : 0;
    return out;
  } catch {
    return {};
  }
}

export function writeMocksPending(db: LocalSqlDb, pending: MocksPending): void {
  if (Object.keys(pending).length === 0) {
    db.prepare(`DELETE FROM app_state WHERE key = ?`).run(MOCKS_PENDING_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(MOCKS_PENDING_KEY, JSON.stringify(pending));
}

/**
 * Adds the workspace's collections that hold local mocks to `pending`
 * (bounded by the collection count). Cloud, non-viewer workspaces only;
 * idempotent. Returns how many ids were added.
 */
export function seedMocksPending(db: LocalSqlDb, workspaceId: string): number {
  const ws = db.prepare(`SELECT local_only, role FROM workspaces WHERE id = ?`).all(workspaceId)[0] as
    | { local_only: number; role: string }
    | undefined;
  if (!ws || ws.local_only || ws.role === 'VIEWER') return 0;
  const ids = db
    .prepare(`SELECT id FROM collections WHERE workspace_id = ? AND deleted_at IS NULL AND mocks <> '[]'`)
    .all(workspaceId) as Array<{ id: string }>;
  if (ids.length === 0) return 0;
  const pending = readMocksPending(db);
  let added = 0;
  for (const { id } of ids) {
    if (pending[id] !== undefined) continue;
    pending[id] = 0;
    added++;
  }
  if (added) writeMocksPending(db, pending);
  return added;
}

/** Drops acked ids (their mocks reached the server). Returns true when something changed. */
export function ackMocksPending(db: LocalSqlDb, ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  const pending = readMocksPending(db);
  let changed = false;
  for (const id of ids) {
    if (pending[id] === undefined) continue;
    delete pending[id];
    changed = true;
  }
  if (changed) writeMocksPending(db, pending);
  return changed;
}

/** Union by mock id: the incoming list first (it wins on the same id), then local-only mocks. */
export function unionMocks(local: readonly unknown[], incoming: readonly unknown[]): { merged: unknown[]; added: boolean } {
  const ids = new Set<unknown>();
  for (const m of incoming) ids.add((m as { id?: unknown } | null)?.id);
  const extra = local.filter((m) => {
    const id = (m as { id?: unknown } | null)?.id;
    return typeof id !== 'string' || !ids.has(id);
  });
  return { merged: [...incoming, ...extra], added: extra.length > 0 };
}

/**
 * The mocks a push may carry for this column value, or null when they cannot
 * sync (over the caps or not valid mock definitions). Such a list stays on
 * this device: the row is pushed without `mocks`, so it never fails the
 * workspace's push with a server 400.
 */
export function pushableMocks(json: string): unknown[] | null {
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const parsed = CollectionMocks.safeParse(list);
  return parsed.success ? parsed.data : null;
}

function parseList(json: string): unknown[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export interface PulledMocksPlan {
  /** Value for the `mocks` column. */
  mocks: string;
  /** Row must stay (or become) dirty: the union added local mocks. */
  dirty: boolean;
  /** The row's only unpushed change is our own merge: no conflict to record. */
  mergeOnlyDirty: boolean;
  /** `pending` was mutated and must be written back. */
  pendingChanged: boolean;
}

/**
 * Mocks for a pulled collection upsert over an existing local row. `pending`
 * is mutated in place (caller persists it when `pendingChanged`); `ts` is the
 * `updated_at` the caller writes.
 */
export function planPulledMocks(
  existing: { id: string; mocks: string; dirty: boolean | number; updatedAt: number },
  incoming: unknown,
  pending: MocksPending | null | undefined,
  ts: number,
  /** F8-03: mocks cap the server refused this collection's list at, if any. */
  refusedCap?: number,
): PulledMocksPlan {
  const mark = pending?.[existing.id];
  const mergeOnlyDirty = !!existing.dirty && !!mark && mark === existing.updatedAt;
  const keep = { mocks: existing.mocks, dirty: false, mergeOnlyDirty, pendingChanged: false };
  // Older backend (no field): keep ours.
  if (!Array.isArray(incoming)) return keep;
  const isPending = !!pending && mark !== undefined;
  // A list over the caps (or over the plan cap the server refused it at, F8-03)
  // is a device-only copy: never overwritten by a pull.
  if (pushableMocks(existing.mocks) === null || overRefusedCap(existing.mocks, refusedCap)) {
    if (isPending) delete pending[existing.id];
    return { ...keep, pendingChanged: isPending };
  }
  // (c) The row carries the user's own edits (pending mark 0, or dirty and not
  // pending): the local mock wins on the same id, the row stays dirty and the
  // user's version is pushed (last write wins, as for any collection edit).
  if (existing.dirty && !mergeOnlyDirty) {
    const { merged } = unionLocalWins(parseList(existing.mocks), incoming);
    if (mocksCapError(merged)) return { ...keep, dirty: true }; // ours as is (it fits the caps)
    return { mocks: JSON.stringify(merged), dirty: true, mergeOnlyDirty, pendingChanged: false };
  }
  if (!isPending) return { ...keep, mocks: JSON.stringify(incoming) };
  const { merged, added } = unionMocks(parseList(existing.mocks), incoming);
  if (!added || mocksCapError(merged)) {
    // Nothing of ours is missing upstream (or the union cannot sync): done.
    delete pending[existing.id];
    return { ...keep, mocks: JSON.stringify(added ? merged : incoming), pendingChanged: true };
  }
  // The row now holds the incoming fields plus our mocks: its dirt is ours.
  pending[existing.id] = ts;
  return { mocks: JSON.stringify(merged), dirty: true, mergeOnlyDirty, pendingChanged: true };
}

/**
 * Live collections of a workspace whose mock list cannot sync (over the caps
 * or invalid legacy data): pushed without `mocks`, so the list exists only
 * here (R4: counts as unpushed when access to the workspace is lost).
 */
export function countDeviceOnlyMocks(
  db: LocalSqlDb,
  workspaceId: string,
  refusedCaps: Record<string, number> = {},
): number {
  const rows = db
    .prepare(`SELECT id, mocks, dirty FROM collections WHERE workspace_id = ? AND deleted_at IS NULL AND mocks != '[]'`)
    .all(workspaceId) as Array<{ id: string; mocks: string; dirty: number }>;
  // Also a clean row whose mocks the server may not have (round 3, #2): a
  // push before the first pull acks a collection without its mocks. Until the
  // workspace's merge ran every local list is unconfirmed; after it, the ids
  // still in `mocks.pending`. Viewers never push mocks: theirs came from the server.
  const unconfirmed = (): ((id: string) => boolean) => {
    const ws = db.prepare(`SELECT role FROM workspaces WHERE id = ?`).all(workspaceId)[0] as { role: string } | undefined;
    if (!ws || ws.role === 'VIEWER') return () => false;
    if (!mergeDone(db, workspaceId)) return () => true;
    const pending = readMocksPending(db);
    return (id) => id in pending;
  };
  const isUnconfirmed = rows.some((r) => !r.dirty) ? unconfirmed() : () => false;
  return rows.filter(
    (r) => pushableMocks(r.mocks) === null || overRefusedCap(r.mocks, refusedCaps[r.id]) || (!r.dirty && isUnconfirmed(r.id)),
  ).length;
}

/** F8-03: the list is longer than the plan cap the server refused it at. */
export function overRefusedCap(json: string, cap: number | undefined): boolean {
  return cap !== undefined && parseList(json).length > cap;
}

function mergeDone(db: LocalSqlDb, workspaceId: string): boolean {
  const row = db.prepare(`SELECT value FROM app_state WHERE key = ?`).all(`sync.backfill.${workspaceId}`)[0] as
    | { value: string }
    | undefined;
  try {
    const v = JSON.parse(row?.value ?? '[]') as unknown;
    return Array.isArray(v) && v.includes(MOCKS_BACKFILL_ENTRY);
  } catch {
    return false;
  }
}

/**
 * Union where the local mock wins on the same id (the row carries the user's
 * own edits): the incoming order with our version of shared ids, then our
 * extra mocks. `changed` = the result differs from `incoming`.
 */
export function unionLocalWins(local: readonly unknown[], incoming: readonly unknown[]): { merged: unknown[]; changed: boolean } {
  const mine = new Map<string, unknown>();
  for (const m of local) {
    const id = (m as { id?: unknown } | null)?.id;
    if (typeof id === 'string') mine.set(id, m);
  }
  const seen = new Set<string>();
  const merged = incoming.map((m) => {
    const id = (m as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !mine.has(id)) return m;
    seen.add(id);
    return mine.get(id);
  });
  for (const m of local) {
    const id = (m as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !seen.has(id)) merged.push(m);
  }
  return { merged, changed: stableJson(merged) !== stableJson(incoming) };
}

/** JSON with sorted object keys (the server's jsonb reorders them). */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/**
 * One-off mocks merge of a workspace from a since=0 collection pull: only the
 * `mocks` column is written, in one transaction. Pending rows are unioned
 * (dirty when the union added something), other rows take the server's list.
 * Pending rows the server does not know are marked dirty so they get pushed.
 *
 * A row dirty with the user's own edits (pending mark 0, or dirty and not
 * pending) keeps its mock on the same id and stays dirty, so the user's
 * version is pushed; the server's other mocks are added. Nothing local is
 * replaced, so no conflict is recorded.
 */
export function applyMocksBackfill(
  db: LocalSqlDb,
  workspaceId: string,
  changes: ReadonlyArray<{ op: string; table: string; rowId: string; data?: Record<string, unknown> }>,
  ts = Date.now(),
): { updated: number; markedDirty: number } {
  const ws = db.prepare(`SELECT role FROM workspaces WHERE id = ?`).all(workspaceId)[0] as
    | { role: string }
    | undefined;
  if (!ws) return { updated: 0, markedDirty: 0 };
  const viewer = ws.role === 'VIEWER';
  const get = db.prepare(`SELECT workspace_id, mocks, dirty, updated_at, deleted_at FROM collections WHERE id = ?`);
  const upd = db.prepare(`UPDATE collections SET mocks = ?, dirty = ?, updated_at = ? WHERE id = ?`);
  const read = (id: string) => get.all(id)[0] as Row | undefined;
  let updated = 0;
  let markedDirty = 0;
  db.exec('BEGIN');
  try {
    const pending = readMocksPending(db);
    let pendingChanged = false;
    const drop = (id: string) => {
      if (pending[id] === undefined) return;
      delete pending[id];
      pendingChanged = true;
    };
    const touched = new Set<string>();
    for (const c of changes) {
      if (c.table !== 'collection') continue;
      touched.add(c.rowId);
      if (c.op === 'delete') {
        drop(c.rowId);
        continue;
      }
      const incoming = c.data?.mocks;
      if (!Array.isArray(incoming)) continue;
      const row = read(c.rowId);
      if (!row || row.workspace_id !== workspaceId || row.deleted_at != null) {
        drop(c.rowId);
        continue;
      }
      const isPending = !viewer && pending[c.rowId] !== undefined;
      if (viewer) drop(c.rowId); // demoted since seeding: viewers never mark dirty
      if (pushableMocks(row.mocks) === null) {
        drop(c.rowId); // device-only list over the caps: left as is
        continue;
      }
      // (c) The row's dirt is the user's own edit (not only our earlier merge):
      // the local mock wins on the same id and the row stays dirty, so the
      // user's version is pushed. Nothing local is replaced: no conflict.
      const ownEdits = !viewer && !!row.dirty && (pending[c.rowId] === undefined || pending[c.rowId] !== row.updated_at);
      if (ownEdits) {
        const { merged } = unionLocalWins(parseList(row.mocks), incoming);
        const next = JSON.stringify(merged);
        if (!mocksCapError(merged) && next !== row.mocks) {
          upd.run(next, 1, ts, c.rowId);
          updated++;
        }
        if (isPending && pending[c.rowId] !== 0) {
          pending[c.rowId] = 0; // not merge-only
          pendingChanged = true;
        }
        continue;
      }
      if (isPending) {
        const local = parseList(row.mocks);
        const { merged, added } = unionMocks(local, incoming);
        if (!added || mocksCapError(merged)) {
          drop(c.rowId);
          const next = JSON.stringify(added ? merged : incoming);
          if (next !== row.mocks) {
            upd.run(next, row.dirty, ts, c.rowId);
            updated++;
          }
          continue;
        }
        // Already dirty with the user's own edits: not merge-only (0).
        const mergeOnly = !row.dirty || pending[c.rowId] === row.updated_at;
        pending[c.rowId] = mergeOnly ? ts : 0;
        pendingChanged = true;
        upd.run(JSON.stringify(merged), 1, ts, c.rowId);
        markedDirty++;
        continue;
      }
      const next = JSON.stringify(incoming);
      if (next === row.mocks) continue;
      if (viewer && row.dirty) continue; // the read-only trigger would abort; discard re-pulls it
      upd.run(next, row.dirty, ts, c.rowId);
      updated++;
    }
    if (!viewer) {
      for (const id of Object.keys(pending)) {
        if (touched.has(id)) continue;
        const row = read(id);
        if (!row || row.deleted_at != null) {
          if (!row || row.workspace_id === workspaceId) drop(id);
          continue;
        }
        if (row.workspace_id !== workspaceId || row.dirty) continue;
        // Not on the server yet: push it with its mocks.
        upd.run(row.mocks, 1, ts, id);
        pending[id] = ts;
        pendingChanged = true;
        markedDirty++;
      }
    }
    if (markedDirty) db.prepare(`UPDATE workspaces SET dirty = 1 WHERE id = ?`).run(workspaceId);
    if (pendingChanged) writeMocksPending(db, pending);
    db.exec('COMMIT');
    if (updated || markedDirty) invalidateMockRoutes();
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { updated, markedDirty };
}

/**
 * A mocks edit may not grow a list past the sync caps (it would fail the
 * workspace's push). A list that is already over them (legacy data) may still
 * shrink, so the user can bring it back under. Throws `MOCKS_TOO_LARGE: …`.
 */
export function assertMocksEdit(next: unknown, existingJson: string): void {
  if (!Array.isArray(next)) return;
  const err = mocksCapError(next);
  if (!err) return;
  const prev = parseList(existingJson);
  const shrinking =
    mocksCapError(prev) !== null && next.length <= prev.length && JSON.stringify(next).length <= existingJson.length;
  if (!shrinking) throw new Error(`${MOCKS_TOO_LARGE}: ${err}`);
}

/** Enabled mocks of a workspace's live collections, in sidebar order (mock server route table). */
export function listEnabledMocks(db: LocalSqlDb, workspaceId: string): MockDefinition[] {
  const rows = db
    .prepare(
      `SELECT mocks FROM collections WHERE workspace_id = ? AND deleted_at IS NULL AND mocks <> '[]'
       ORDER BY sort_order, name`,
    )
    .all(workspaceId) as Array<{ mocks: string }>;
  const out: MockDefinition[] = [];
  for (const r of rows) {
    for (const m of parseList(r.mocks) as MockDefinition[]) if (m && m.enabled !== false) out.push(m);
  }
  return out;
}

// Mock server route-table invalidation. Every write path that can change a
// collection's mocks (local edit, delete, duplicate, pull, the one-off merge,
// discard, workspace removal) bumps this counter; the server rebuilds its
// table when the counter or the active workspace changed. One number in
// memory: no query per request, no timer.
let mockRoutesVersionValue = 0;

export function invalidateMockRoutes(): void {
  mockRoutesVersionValue++;
}

export function mockRoutesVersion(): number {
  return mockRoutesVersionValue;
}
