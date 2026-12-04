// F3-00: one descriptor per synced table added after F2 (docs/decisions/F3.md).
//
// The legacy tables (collections, api_requests, environments) keep their
// hand-written sync code. Every loop over "all synced tables" walks those
// three plus this registry: push (engine dirtyChanges), pull
// (applyPulledChange), dirty bookkeeping, view-only pending, discard, the
// read-only triggers and conflict labels.
//
// Adding a type: a local table with the standard columns
//   id TEXT PK, workspace_id, dirty, remote_revision TEXT DEFAULT '0',
//   deleted_at, created_at, updated_at
// created before migrateWorkspaceRole runs (connection.ts), its name in
// READ_ONLY_TABLES (readonly.ts), a descriptor below, and the matching server
// descriptor in apps/backend/src/sync/registry.ts.
//
// No electron import: runs on node:sqlite in unit tests.

import { CHAIN_BOARD_MAX_BYTES, GLOBALS_MAX_BYTES, type SyncTable } from '@volt/shared';

/** Backend protocol version that introduced the registry tables (F3). Not SYNC_VERSION: that moves with each phase. */
const REGISTRY_MIN_SERVER = 3;

import { EMPTY_BOARD_JSON, canonicalPulledBoardJson } from '../db/chain-boards';

import { preserveLocalOnPull, toSharedVariables, type LocalSqlDb, type VariableRow } from '../db/variable-local';

/** A raw row of a registry table (snake_case columns as stored). */
export interface LocalSyncRow {
  id: string;
  workspace_id: string;
  dirty: number;
  remote_revision: string;
  deleted_at: number | null;
  created_at: number;
  updated_at: number;
  [col: string]: unknown;
}

export interface LocalSyncDescriptor<Row extends LocalSyncRow = LocalSyncRow> {
  /** Wire name. */
  table: SyncTable;
  /** SQLite table. */
  local: string;
  /** Server syncVersion needed before this table is pushed. */
  minServer: number;
  /** Wire JSON cap, enforced on write in main. */
  maxBytes: number;
  /** Row → push payload: drops local-only columns, shares variables. */
  toWire(row: Row): Record<string, unknown>;
  /** Pull payload → content columns. An undefined field keeps `existing`. */
  fromWire(d: Record<string, unknown>, existing?: Row): Record<string, unknown>;
  /** Runs before a pull overwrites an existing row (same transaction). */
  beforeOverwrite?(db: LocalSqlDb, rowId: string, existing: Row, d: Record<string, unknown>): void;
  /** Name for the oversize message and the conflict banner. */
  label(row: Row): string;
}

function sharedVariablesOf(json: unknown): unknown[] {
  if (typeof json !== 'string') return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? toSharedVariables(v as VariableRow[]) : [];
  } catch {
    return [];
  }
}

/** F3-01: one row per workspace, rowId = workspaceId. */
export const globalsDescriptor: LocalSyncDescriptor = {
  table: 'globals',
  local: 'workspace_globals',
  minServer: REGISTRY_MIN_SERVER,
  maxBytes: GLOBALS_MAX_BYTES,
  toWire: (row) => ({ id: row.id, variables: sharedVariablesOf(row.variables) }),
  fromWire: (d, existing) => ({
    variables: d.variables !== undefined ? JSON.stringify(d.variables ?? []) : (existing?.variables ?? '[]'),
  }),
  // F1-04: a pull never destroys this device's secret values.
  beforeOverwrite: (db, rowId, existing, d) =>
    preserveLocalOnPull(db, 'global', rowId, existing.variables as string, d.variables),
  label: () => 'Globals',
};

function parseBoard(json: unknown): unknown {
  try {
    return JSON.parse(typeof json === 'string' ? json : EMPTY_BOARD_JSON) as unknown;
  } catch {
    return JSON.parse(EMPTY_BOARD_JSON) as unknown;
  }
}

/**
 * F3-02: one row per chain board, whole-board last-write-wins. `viewport`,
 * `legacy_id` and the derived `node_count`/`edge_count` stay local: the wire form
 * is `{ id, name, board, folder }`, and a pull never touches viewport or legacy_id.
 */
export const chainBoardDescriptor: LocalSyncDescriptor = {
  table: 'chain_board',
  local: 'chain_boards',
  minServer: REGISTRY_MIN_SERVER,
  maxBytes: CHAIN_BOARD_MAX_BYTES,
  toWire: (row) => ({ id: row.id, name: row.name, board: parseBoard(row.board), folder: row.folder ?? null }),
  fromWire: (d, existing) => {
    const name = typeof d.name === 'string' ? d.name : (existing?.name ?? 'Untitled chain');
    // UI-NAV-01: absent (an older server) keeps the local group; null clears it.
    const folder = d.folder === undefined ? (existing?.folder ?? null) : typeof d.folder === 'string' ? d.folder : null;
    if (d.board === undefined) {
      return {
        name,
        folder,
        board: existing?.board ?? EMPTY_BOARD_JSON,
        node_count: existing?.node_count ?? 0,
        edge_count: existing?.edge_count ?? 0,
      };
    }
    const { nodes, edges } = (d.board ?? {}) as { nodes?: unknown; edges?: unknown };
    // Schema key order (the server's jsonb reorders keys), so an unchanged
    // board compares equal to the local row (applyPulledDoc keeps updated_at).
    // A plain reorder, not a zod parse: the server validated the board.
    return {
      name,
      folder,
      board: d.board === null ? EMPTY_BOARD_JSON : (canonicalPulledBoardJson(d.board) ?? JSON.stringify(d.board)),
      node_count: Array.isArray(nodes) ? nodes.length : 0,
      edge_count: Array.isArray(edges) ? edges.length : 0,
    };
  },
  label: (row) => `Chain '${String(row.name ?? '')}'`,
};

export const SYNC_REGISTRY: readonly LocalSyncDescriptor[] = [globalsDescriptor, chainBoardDescriptor];

export function descriptorFor(table: string): LocalSyncDescriptor | undefined {
  return SYNC_REGISTRY.find((d) => d.table === table);
}

/** Wire tables a pull asks for: the legacy three plus the registry. */
export function pullTables(): string[] {
  return ['collection', 'request', 'environment', ...SYNC_REGISTRY.map((d) => d.table)];
}

/** Dirty rows of every registry table in a workspace (push order = registry order). */
export function listDirtyDocs(
  db: LocalSqlDb,
  workspaceId: string,
): Array<{ desc: LocalSyncDescriptor; row: LocalSyncRow }> {
  const out: Array<{ desc: LocalSyncDescriptor; row: LocalSyncRow }> = [];
  for (const desc of SYNC_REGISTRY) {
    const rows = db
      .prepare(`SELECT * FROM ${desc.local} WHERE workspace_id = ? AND dirty = 1`)
      .all(workspaceId) as LocalSyncRow[];
    for (const row of rows) out.push({ desc, row });
  }
  return out;
}

export function countDirtyDocs(db: LocalSqlDb, workspaceId: string): number {
  let n = 0;
  for (const desc of SYNC_REGISTRY) {
    const r = db
      .prepare(`SELECT COUNT(*) AS n FROM ${desc.local} WHERE workspace_id = ? AND dirty = 1`)
      .all(workspaceId)[0] as { n: number } | undefined;
    n += Number(r?.n ?? 0);
  }
  return n;
}

/**
 * Push ack for a registry row: store the revision, clear dirty only if the
 * row was not edited while the push was in flight. Returns false for a table
 * that is not in the registry.
 */
export function ackDoc(
  db: LocalSqlDb,
  a: { table: string; rowId: string; revision: string; updatedAt?: number },
): boolean {
  const desc = descriptorFor(a.table);
  if (!desc) return false;
  db.prepare(`UPDATE ${desc.local} SET remote_revision = ? WHERE id = ?`).run(a.revision, a.rowId);
  if (a.updatedAt !== undefined) {
    db.prepare(`UPDATE ${desc.local} SET dirty = 0 WHERE id = ? AND updated_at = ?`).run(a.rowId, a.updatedAt);
  }
  return true;
}

/**
 * Live registry rows that exist only on this device (`dirty = 0`,
 * `remote_revision = '0'`: imported over the caps, or parked after a
 * SYNC_ROW_LIMIT). Not in any dirty count, yet nowhere else: losing access
 * to the workspace must keep it as an offline copy (R4).
 */
export function countDeviceOnlyDocs(db: LocalSqlDb, workspaceId: string): number {
  let n = 0;
  for (const desc of SYNC_REGISTRY) {
    const r = db
      .prepare(
        `SELECT COUNT(*) AS n FROM ${desc.local}
         WHERE workspace_id = ? AND dirty = 0 AND remote_revision = '0' AND deleted_at IS NULL`,
      )
      .all(workspaceId)[0] as { n: number } | undefined;
    n += Number(r?.n ?? 0);
  }
  return n;
}

/**
 * The server refused this row for a per-workspace cap (SYNC_ROW_LIMIT): keep
 * it on this device only. It is no longer dirty (never retried on its own)
 * and counts as never pushed (`remote_revision = '0'`), the same state as a
 * board imported over the caps, so a later save syncs it once a slot is free.
 * Returns false when there was no dirty row to park (the caller then treats
 * the 400 as an ordinary error, so a bogus answer cannot loop).
 */
export function parkDoc(db: LocalSqlDb, workspaceId: string, table: string, rowId: string): boolean {
  const desc = descriptorFor(table);
  if (!desc) return false;
  // Scoped to the pushing workspace: a server naming another workspace's row
  // must not touch it (round 3, #4).
  const r = db
    .prepare(`UPDATE ${desc.local} SET dirty = 0, remote_revision = '0' WHERE id = ? AND workspace_id = ? AND dirty = 1`)
    .run(rowId, workspaceId) as { changes?: number | bigint };
  return Number(r.changes ?? 0) > 0;
}

/**
 * Apply one pulled change of a registry table. Runs inside the caller's
 * transaction. A row of another workspace is skipped; a dirty local row is
 * overwritten and its wire form returned as the conflict's previous state.
 */
export function applyPulledDoc(
  db: LocalSqlDb,
  workspaceId: string,
  change: { op: 'upsert' | 'delete'; table: string; rowId: string; revision: string; data?: Record<string, unknown> },
  ts = Date.now(),
): { conflict: { previousState: object } | null } {
  const desc = descriptorFor(change.table);
  if (!desc) return { conflict: null }; // a table this build does not know
  const existing = db.prepare(`SELECT * FROM ${desc.local} WHERE id = ?`).all(change.rowId)[0] as
    | LocalSyncRow
    | undefined;
  if (existing && existing.workspace_id !== workspaceId) return { conflict: null };
  const conflict = existing?.dirty ? { previousState: desc.toWire(existing) } : null;

  if (change.op === 'delete') {
    db.prepare(
      `UPDATE ${desc.local} SET deleted_at = ?, dirty = 0, remote_revision = ? WHERE id = ? AND workspace_id = ?`,
    ).run(ts, change.revision, change.rowId, workspaceId);
    return { conflict };
  }

  const d = change.data ?? {};
  if (existing) desc.beforeOverwrite?.(db, change.rowId, existing, d);
  const cols = desc.fromWire(d, existing);
  const names = Object.keys(cols);
  const values = names.map((n) => cols[n]);
  // Same content as the live local row (an echo or backfill of our own clean
  // row): keep updated_at, so an open editor's base does not go stale.
  const same =
    !!existing &&
    existing.deleted_at == null &&
    names.every((n) => sameValue((existing as Record<string, unknown>)[n], cols[n]));
  // R7: a change always moves updated_at forward (local writes may run ahead
  // of the clock), so the stale-save guard never sees the renderer's base again.
  const updatedAt = same
    ? Number(existing.updated_at)
    : existing
      ? Math.max(ts, Number(existing.updated_at) + 1)
      : ts;
  db.prepare(
    `INSERT INTO ${desc.local} (id, workspace_id, ${names.join(', ')}, dirty, remote_revision, deleted_at, created_at, updated_at)
     VALUES (?, ?, ${names.map(() => '?').join(', ')}, 0, ?, NULL, ?, ?)
     ON CONFLICT(id) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`).join(', ')},
       dirty = 0, remote_revision = excluded.remote_revision, deleted_at = NULL, updated_at = excluded.updated_at`,
  ).run(change.rowId, workspaceId, ...values, change.revision, ts, updatedAt);
  return { conflict };
}

const sameValue = (a: unknown, b: unknown) =>
  (a ?? null) === (b ?? null) || (typeof a !== 'object' && typeof b !== 'object' && String(a) === String(b));
