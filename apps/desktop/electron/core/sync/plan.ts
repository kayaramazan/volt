// F8-03/F8-04 desktop side: rows the server refused for a plan limit, the
// account plan state from GET /api/workspaces, and the plan read-only flag.
// Kept free of Electron and drizzle so tests run it on node:sqlite.
//
// Resource notes: no timer, no listener. The refusal record is one small
// app_state value per workspace (bounded by its collection count), written
// only when a push is refused and removed once nothing is device-only.

import {
  PLANS,
  type AccountPlan,
  type PlanTierName,
  type SyncRefusedRow,
  type SyncRowLimitKey,
  type WorkspaceAccount,
} from '@volt/shared';

import type { LocalSqlDb } from '../db/variable-local';
import { parkDoc } from './registry';

const REFUSED_PREFIX = 'plan.refused.';
const ACCOUNT_PREFIX = 'plan.account.';

/** Per-workspace record of plan refusals. */
export interface PlanRefusals {
  /** Limit key → cap the server reported (for "Plan limits reached: 500 requests"). */
  limits: Partial<Record<SyncRowLimitKey, number>>;
  /** Collection id → mocks cap: its local list stays on this device while longer. */
  mocks: Record<string, number>;
}

function readState(db: LocalSqlDb, key: string): string | null {
  const row = db.prepare(`SELECT value FROM app_state WHERE key = ?`).all(key)[0] as { value: string } | undefined;
  return row?.value ?? null;
}

function writeState(db: LocalSqlDb, key: string, value: string | null): void {
  if (value === null) db.prepare(`DELETE FROM app_state WHERE key = ?`).run(key);
  else db.prepare(`INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

export function readRefusals(db: LocalSqlDb, workspaceId: string): PlanRefusals | null {
  const raw = readState(db, REFUSED_PREFIX + workspaceId);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<PlanRefusals>;
    return { limits: v.limits ?? {}, mocks: v.mocks ?? {} };
  } catch {
    return null;
  }
}

function writeRefusals(db: LocalSqlDb, workspaceId: string, r: PlanRefusals | null): void {
  const empty = !r || (Object.keys(r.limits).length === 0 && Object.keys(r.mocks).length === 0);
  writeState(db, REFUSED_PREFIX + workspaceId, empty ? null : JSON.stringify(r));
}

export function clearRefusals(db: LocalSqlDb, workspaceId: string): void {
  writeState(db, REFUSED_PREFIX + workspaceId, null);
}

/** Mocks cap per collection the server refused (empty when none). */
export function refusedMocksCaps(db: LocalSqlDb, workspaceId: string): Record<string, number> {
  return readRefusals(db, workspaceId)?.mocks ?? {};
}

/**
 * Keep a refused legacy row on this device: `dirty = 0`, never synced
 * (`remote_revision = '0'`), like F3 `parkDoc` for registry tables. Its next
 * edit marks it dirty again and the push retries it (no timer).
 */
const LEGACY_LOCAL: Record<string, string> = { request: 'api_requests', environment: 'environments' };

export function parkLegacyRow(db: LocalSqlDb, workspaceId: string, table: string, rowId: string): boolean {
  const local = LEGACY_LOCAL[table];
  if (!local) return false;
  const r = db
    .prepare(`UPDATE ${local} SET dirty = 0, remote_revision = '0' WHERE id = ? AND workspace_id = ? AND dirty = 1`)
    .run(rowId, workspaceId) as { changes?: number | bigint };
  return Number(r.changes ?? 0) > 0;
}

/**
 * Apply a push's `refused` list in one transaction: rows are parked as
 * device-only (registry and legacy tables); a refused collection was applied
 * without its mocks, so only its mocks cap is recorded. Returns how many rows
 * were parked.
 */
export function applyRefusals(db: LocalSqlDb, workspaceId: string, refused: readonly SyncRefusedRow[]): number {
  if (refused.length === 0) return 0;
  const rec = readRefusals(db, workspaceId) ?? { limits: {}, mocks: {} };
  let parked = 0;
  db.exec('BEGIN');
  try {
    for (const r of refused) {
      if (r.limit === 'folderReadOnly') continue; // handled by applyFolderRefusals
      rec.limits[r.limit] = r.max;
      if (r.table === 'collection') {
        rec.mocks[r.rowId] = r.max;
        continue;
      }
      if (parkDoc(db, workspaceId, r.table, r.rowId) || parkLegacyRow(db, workspaceId, r.table, r.rowId)) parked++;
    }
    writeRefusals(db, workspaceId, rec);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return parked;
}

/** A collection's mocks reached the server (they fit again): forget its cap. */
export function ackRefusedMocks(db: LocalSqlDb, workspaceId: string, collectionIds: readonly string[]): void {
  if (collectionIds.length === 0) return;
  const rec = readRefusals(db, workspaceId);
  if (!rec) return;
  let changed = false;
  for (const id of collectionIds) {
    if (id in rec.mocks) {
      delete rec.mocks[id];
      changed = true;
    }
  }
  if (changed) writeRefusals(db, workspaceId, rec);
}

/** Never-synced requests kept on this device (parked by a plan refusal). */
export function countDeviceOnlyRequests(db: LocalSqlDb, workspaceId: string): number {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS n FROM api_requests
       WHERE workspace_id = ? AND dirty = 0 AND remote_revision = '0' AND deleted_at IS NULL`,
    )
    .all(workspaceId)[0] as { n: number } | undefined;
  return Number(r?.n ?? 0);
}

/** Mocks the push may carry for a collection with a recorded cap: null while longer. */
export function mocksFitRefusedCap(list: readonly unknown[], cap: number | undefined): boolean {
  return cap === undefined || list.length <= cap;
}

// ─────────────────────────────────────────────────────────
// Account plan (GET /api/workspaces `account`), cached per user for offline
// ─────────────────────────────────────────────────────────

export function readAccount(db: LocalSqlDb, userId: string): WorkspaceAccount | null {
  const raw = readState(db, ACCOUNT_PREFIX + userId);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as WorkspaceAccount;
  } catch {
    return null;
  }
}

/** Store the account object; returns true when it changed. `null` (old server) clears it. */
export function writeAccount(db: LocalSqlDb, userId: string, account: WorkspaceAccount | null): boolean {
  const next = account ? JSON.stringify(account) : null;
  if (readState(db, ACCOUNT_PREFIX + userId) === next) return false;
  writeState(db, ACCOUNT_PREFIX + userId, next);
  return true;
}

/** Plan whose limits apply now (restricted → its fallback row). */
export function limitsTier(p: Pick<AccountPlan, 'plan' | 'state'>): PlanTierName {
  const plan = (p.plan in PLANS ? p.plan : 'FREE') as PlanTierName;
  return p.state === 'restricted' ? PLANS[plan].restrictedTo : plan;
}
