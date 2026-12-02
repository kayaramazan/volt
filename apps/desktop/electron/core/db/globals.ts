// F3-01: global variables per workspace (docs/decisions/F3.md, "F3-01").
//
// Two layers, one rule:
//   - the shared list: `workspace_globals` (one row per workspace, id =
//     workspace id), synced through the registry (sync/registry.ts). It is
//     written only by explicit edits in GlobalsModal (`saveWorkspaceGlobals`).
//     Secret values are "" in it.
//   - this device's values: `variable_local_values` with scope 'global',
//     scope_id = workspace id. Script writes (volt.globals.set), chain
//     extracts and secret values live here. Never synced, never dirty, so
//     viewers can still run scripts and chains.
// Effective globals = shared (enabled) overlaid by every local key.
//
// Written against the minimal SQL interface of variable-local.ts so it runs
// on better-sqlite3 in the app and on node:sqlite in unit tests.

import { GLOBALS_MAX_BYTES, GLOBALS_MAX_VARIABLES } from '@volt/shared';

import {
  applyLocalPlan,
  planVariableWrite,
  readLocalValues,
  sameVariables,
  toSharedVariables,
  type LocalSqlDb,
  type VariableRow,
} from './variable-local';

export const WORKSPACE_GLOBALS_DDL = `
  CREATE TABLE IF NOT EXISTS workspace_globals (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    variables TEXT NOT NULL DEFAULT '[]',
    dirty INTEGER NOT NULL DEFAULT 0,
    remote_revision TEXT NOT NULL DEFAULT '0',
    deleted_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS workspace_globals_dirty_idx ON workspace_globals(workspace_id, dirty);
`;

/**
 * app_state flag of the one-off copy of legacy app-wide globals. Not
 * "globals.workspace.v1": every `globals.*` key is read as a global by older
 * builds and by the CLI fallback, so the flag would show up as one.
 */
export const GLOBALS_MIGRATION_FLAG = 'migrate.globals.workspace.v1';
const LEGACY_PREFIX = 'globals.';

/** Thrown (message prefix) when a save exceeds the F3-01 caps. */
export const GLOBALS_TOO_LARGE = 'GLOBALS_TOO_LARGE';

function parseVars(json: string | null | undefined): VariableRow[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as VariableRow[]) : [];
  } catch {
    return [];
  }
}

/**
 * Text form of a script/extract value. Local values are strings (like every
 * variable), so non-strings are stored JSON-encoded: the same text `{{name}}`
 * substitution produced for them before F3-01. null/undefined = unset.
 */
export function globalValueText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Legacy app_state value (JSON text) → local value text; null = skip (it never resolved). */
function legacyText(raw: string): string | null {
  try {
    return globalValueText(JSON.parse(raw));
  } catch {
    return raw;
  }
}

/**
 * One-off job behind GLOBALS_MIGRATION_FLAG: every legacy app_state
 * `globals.<key>` becomes a device-local value of that key in every workspace
 * on this device (INSERT OR IGNORE, one transaction). No shared row is created
 * and nothing is marked dirty, so no value or key name leaves the device.
 * app_state is left in place for a downgraded build. With legacy globals but
 * no workspace yet the flag stays unset, so the next start retries.
 * Returns the number of rows inserted.
 */
export function migrateLegacyGlobals(db: LocalSqlDb, ts = Date.now()): number {
  if (db.prepare(`SELECT value FROM app_state WHERE key = ?`).all(GLOBALS_MIGRATION_FLAG).length > 0) return 0;
  const legacy = (
    db.prepare(`SELECT key, value FROM app_state WHERE key LIKE ?`).all(`${LEGACY_PREFIX}%`) as Array<{
      key: string;
      value: string;
    }>
  )
    .map((r) => ({ key: r.key.slice(LEGACY_PREFIX.length), value: legacyText(r.value) }))
    .filter((r): r is { key: string; value: string } => r.key !== '' && r.value !== null);
  const wss = db.prepare(`SELECT id FROM workspaces`).all() as Array<{ id: string }>;
  if (legacy.length > 0 && wss.length === 0) return 0;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO variable_local_values (scope, scope_id, key, value, updated_at) VALUES ('global', ?, ?, ?, ?)`,
  );
  let inserted = 0;
  db.exec('BEGIN');
  try {
    for (const w of wss) {
      for (const g of legacy) {
        const r = ins.run(w.id, g.key, g.value, ts) as { changes?: number | bigint };
        inserted += Number(r.changes ?? 0);
      }
    }
    db.prepare(`INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)`).run(GLOBALS_MIGRATION_FLAG, String(ts));
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return inserted;
}

export interface WorkspaceGlobalsState {
  /** Shared list (as stored; secret values ""). Empty when there is no row. */
  shared: VariableRow[];
  /** This device's values: key → value. */
  local: Map<string, string>;
}

/** One PK read plus one indexed local select. */
export function readWorkspaceGlobals(db: LocalSqlDb, workspaceId: string): WorkspaceGlobalsState {
  const row = db
    .prepare(`SELECT variables FROM workspace_globals WHERE id = ? AND deleted_at IS NULL`)
    .all(workspaceId)[0] as { variables: string } | undefined;
  return {
    shared: parseVars(row?.variables),
    local: readLocalValues(db, 'global', [workspaceId]).get(workspaceId) ?? new Map(),
  };
}

/** Effective globals: shared (enabled) overlaid by every local key. */
export function effectiveGlobals(state: WorkspaceGlobalsState): Record<string, string> {
  const out: Record<string, string> = {};
  // A disabled shared key does not resolve, even with a local value (same
  // rule as environments). A local value applies when its shared key is
  // enabled or when no shared key has that name (device-only keys).
  const disabled = new Set<string>();
  for (const v of state.shared) {
    if (!v || !v.key) continue;
    if (v.enabled === false) {
      if (!(v.key in out)) disabled.add(v.key);
      continue;
    }
    disabled.delete(v.key);
    out[v.key] = v.value ?? '';
  }
  for (const [k, v] of state.local) if (!disabled.has(k)) out[k] = v;
  return out;
}

/**
 * What GlobalsModal shows: the shared list with this device's value
 * (`localValue`) and, separately, the keys that exist only on this device.
 */
export function globalsView(state: WorkspaceGlobalsState): {
  variables: Array<VariableRow & { localValue: string | null }>;
  localOnly: Array<{ key: string; value: string }>;
} {
  const sharedKeys = new Set(state.shared.map((v) => v.key));
  return {
    variables: state.shared.map((v) => ({ ...v, localValue: state.local.get(v.key) ?? null })),
    localOnly: [...state.local]
      .filter(([k]) => !sharedKeys.has(k))
      .map(([key, value]) => ({ key, value }))
      .sort((a, b) => a.key.localeCompare(b.key)),
  };
}

/**
 * Explicit edit of the shared list (GlobalsModal). Secret values and
 * `localValue` go to the local table (F1-04 rules); the row is written with
 * dirty = 1 only when the shared form changed, so a "Set your value" edit
 * works in view-only workspaces. Local keys that are not in the list stay
 * (they are this device's own globals). One savepoint: a viewer's rejected row
 * write (trg_readonly_workspace_globals) leaves nothing behind.
 * Returns 'shared' when the synced row changed.
 */
export function saveWorkspaceGlobals(
  db: LocalSqlDb,
  workspaceId: string,
  incoming: unknown,
  ts = Date.now(),
): 'none' | 'local' | 'shared' {
  const vars = (Array.isArray(incoming) ? (incoming as VariableRow[]) : []).filter(
    (v) => v && typeof v.key === 'string' && v.key.trim() !== '',
  );
  const row = db
    .prepare(`SELECT variables, deleted_at AS deletedAt FROM workspace_globals WHERE id = ?`)
    .all(workspaceId)[0] as { variables: string; deletedAt: number | null } | undefined;
  const live = row && row.deletedAt == null ? parseVars(row.variables) : [];
  const local = readLocalValues(db, 'global', [workspaceId]).get(workspaceId) ?? new Map<string, string>();
  const keys = new Set(vars.map((v) => v.key));
  // Only keys of the list are planned, so local-only keys are never deleted.
  const scoped = new Map([...local].filter(([k]) => keys.has(k)));
  const previousSecretKeys = new Set(live.filter((v) => v.secret === true).map((v) => v.key));
  const plan = planVariableWrite(vars, scoped, previousSecretKeys);

  const json = JSON.stringify(plan.shared);
  if (plan.shared.length > GLOBALS_MAX_VARIABLES) {
    throw new Error(`${GLOBALS_TOO_LARGE}: Globals can have at most ${GLOBALS_MAX_VARIABLES} variables.`);
  }
  if (Buffer.byteLength(json) > GLOBALS_MAX_BYTES) {
    throw new Error(`${GLOBALS_TOO_LARGE}: Globals are larger than ${GLOBALS_MAX_BYTES / 1024} KB.`);
  }
  const sameShared = sameVariables(toSharedVariables(live), plan.shared);
  const localChanged = plan.upserts.length + plan.deletes.length > 0;
  if (sameShared && !localChanged) return 'none';

  db.exec('SAVEPOINT globals_save');
  try {
    applyLocalPlan(db, 'global', workspaceId, plan, ts);
    if (!sameShared) {
      db.prepare(
        `INSERT INTO workspace_globals (id, workspace_id, variables, dirty, remote_revision, deleted_at, created_at, updated_at)
         VALUES (?, ?, ?, 1, '0', NULL, ?, ?)
         ON CONFLICT(id) DO UPDATE SET variables = excluded.variables, dirty = 1, deleted_at = NULL,
           updated_at = excluded.updated_at`,
      ).run(workspaceId, workspaceId, json, ts, ts);
    }
    db.exec('RELEASE globals_save');
  } catch (e) {
    db.exec('ROLLBACK TO globals_save');
    db.exec('RELEASE globals_save');
    throw e;
  }
  return sameShared ? 'local' : 'shared';
}

/**
 * Script write (volt.globals.set / unset) or chain extract: only this
 * device's value changes. Never touches the synced row, never dirty.
 */
export function setLocalGlobal(
  db: LocalSqlDb,
  workspaceId: string,
  key: string,
  value: string | null,
  ts = Date.now(),
): void {
  applyLocalPlan(
    db,
    'global',
    workspaceId,
    value === null ? { upserts: [], deletes: [key] } : { upserts: [[key, value]], deletes: [] },
    ts,
  );
}
