// F1-04: each user's own variable values (docs/decisions/F1.md, "F1-04").
//
// `variable_local_values` is a local-only table that never syncs. It holds the
// "current value" of a variable on this device: every secret value, and values
// written by scripts (pm.environment.set). The effective value of a variable is
// `local ?? shared`. For `secret: true` the shared JSON value is always "".
//
// Written against a minimal SQL interface so it runs on better-sqlite3 in the
// app and on node:sqlite in unit tests. No electron import.

import { isReadOnlyError } from './readonly';

/**
 * `global` (F3-01): scope_id = workspace id. Unlike the other scopes, local
 * keys that are not in the shared list are kept: they are this device's own
 * globals (script writes, chain extracts, migrated legacy globals).
 */
export type LocalScope = 'environment' | 'collection' | 'global';

/** What MCP tools return instead of a secret value. */
export const SECRET_MASK = '********';
/** app_state flag of the one-off copy of existing secret values. */
export const SECRETS_LOCAL_FLAG = 'secrets.local.v1';
export const SECRETS_LOCAL_BATCH = 200;

export const VARIABLE_LOCAL_DDL = `
  CREATE TABLE IF NOT EXISTS variable_local_values (
    scope TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (scope, scope_id, key)
  ) WITHOUT ROWID;
`;

export interface LocalSqlDb {
  exec(sql: string): unknown;
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
}

export interface VariableRow {
  key: string;
  value: string;
  secret?: boolean;
  enabled?: boolean;
  localValue?: string | null;
  [extra: string]: unknown;
}

/** Effective value: this device's value when it has one, else the shared one. */
export function effectiveValue(v: { value: string; localValue?: string | null }): string {
  return v.localValue ?? v.value;
}

/**
 * Local values of several rows of one scope, in one indexed query:
 * scope_id → (key → value).
 */
export function readLocalValues(
  db: LocalSqlDb,
  scope: LocalScope,
  scopeIds: string[],
): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  if (scopeIds.length === 0) return out;
  const rows = db
    .prepare(
      `SELECT scope_id AS scopeId, key, value FROM variable_local_values
       WHERE scope = ? AND scope_id IN (SELECT value FROM json_each(?))`,
    )
    .all(scope, JSON.stringify(scopeIds)) as Array<{ scopeId: string; key: string; value: string }>;
  for (const r of rows) {
    let m = out.get(r.scopeId);
    if (!m) out.set(r.scopeId, (m = new Map()));
    m.set(r.key, r.value);
  }
  return out;
}

/** Variables with `localValue` filled from `local` (null when this device has none). */
export function withLocalValues<V extends { key: string }>(
  vars: V[],
  local: Map<string, string> | undefined,
): Array<V & { localValue: string | null }> {
  return vars.map((v) => ({ ...v, localValue: local?.get(v.key) ?? null }));
}

/** Shared form of a variable list: secrets blanked, `localValue` dropped. */
export function toSharedVariables<V extends VariableRow>(vars: V[]): Array<Omit<V, 'localValue'>> {
  return vars.map((v) => {
    const { localValue: _local, ...rest } = v;
    return v.secret === true ? { ...rest, value: '' } : rest;
  });
}

function canonical(v: unknown): string {
  if (!v || typeof v !== 'object') return JSON.stringify(v);
  const o = v as Record<string, unknown>;
  // Defaults compare equal to absent: secretRef null, enabled true, secret false.
  const isDefault = (k: string) =>
    o[k] === undefined ||
    (k === 'secretRef' && o[k] === null) ||
    (k === 'enabled' && o[k] === true) ||
    (k === 'secret' && o[k] === false);
  return JSON.stringify(
    Object.keys(o)
      .filter((k) => !isDefault(k))
      .sort()
      .map((k) => [k, o[k]]),
  );
}

/**
 * True when two shared variable lists are the same, ignoring key order (the
 * IPC schema re-orders object keys). Lets a save that only changed this
 * device's values skip the synced row: no dirty flag, no push, and it works
 * in viewer workspaces.
 */
export function sameVariables(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (canonical(a[i]) !== canonical(b[i])) return false;
  return true;
}

export interface LocalWritePlan {
  shared: VariableRow[];
  upserts: Array<[key: string, value: string]>;
  deletes: string[];
}

/**
 * Split an incoming variable list (from the editor, MCP, imports) into the
 * shared JSON and the local-table changes:
 * - `localValue` string → this device's value ("" clears it); null → cleared.
 * - Without `localValue`, a secret's non-empty `value` becomes the local value
 *   (the masked placeholder means "unchanged").
 * - Local entries whose key is gone are deleted.
 * - A key in `previousSecretKeys` that is no longer secret loses its local
 *   entry, so the new shared value is not shadowed by the old secret.
 */
export function planVariableWrite(
  incoming: VariableRow[],
  existingLocal: Map<string, string>,
  previousSecretKeys?: ReadonlySet<string>,
): LocalWritePlan {
  const upserts: Array<[string, string]> = [];
  const deletes = new Set<string>();
  const keys = new Set<string>();
  for (const v of incoming) {
    if (!v.key) continue;
    keys.add(v.key);
    let next: string | null | undefined;
    if (v.secret !== true && previousSecretKeys?.has(v.key)) next = null;
    else if (typeof v.localValue === 'string') next = v.localValue === '' ? null : v.localValue;
    else if (v.localValue === null) next = null;
    else if (v.secret === true && v.value !== '' && v.value !== SECRET_MASK) next = v.value;
    if (next === undefined) continue;
    if (next === null) {
      if (existingLocal.has(v.key)) deletes.add(v.key);
    } else if (existingLocal.get(v.key) !== next) {
      upserts.push([v.key, next]);
      deletes.delete(v.key);
    }
  }
  for (const k of existingLocal.keys()) if (!keys.has(k)) deletes.add(k);
  return { shared: toSharedVariables(incoming) as VariableRow[], upserts, deletes: [...deletes] };
}

export function applyLocalPlan(
  db: LocalSqlDb,
  scope: LocalScope,
  scopeId: string,
  plan: Pick<LocalWritePlan, 'upserts' | 'deletes'>,
  ts = Date.now(),
): void {
  if (plan.upserts.length > 0) {
    const up = db.prepare(
      `INSERT INTO variable_local_values (scope, scope_id, key, value, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (scope, scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    for (const [k, v] of plan.upserts) up.run(scope, scopeId, k, v, ts);
  }
  if (plan.deletes.length > 0) {
    const del = db.prepare(`DELETE FROM variable_local_values WHERE scope = ? AND scope_id = ? AND key = ?`);
    for (const k of plan.deletes) del.run(scope, scopeId, k);
  }
}

/** Set (or with null, clear) one local value. Never touches the synced row. */
export function setLocalValue(
  db: LocalSqlDb,
  scope: LocalScope,
  scopeId: string,
  key: string,
  value: string | null,
): void {
  applyLocalPlan(db, scope, scopeId, value === null ? { upserts: [], deletes: [key] } : { upserts: [[key, value]], deletes: [] });
}

/** Remove every local value of the given rows (workspace delete). */
export function deleteLocalValuesFor(db: LocalSqlDb, scope: LocalScope, scopeIds: string[]): void {
  if (scopeIds.length === 0) return;
  db.prepare(
    `DELETE FROM variable_local_values WHERE scope = ? AND scope_id IN (SELECT value FROM json_each(?))`,
  ).run(scope, JSON.stringify(scopeIds));
}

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
 * Pull rule: before an incoming row overwrites the local JSON, keep this
 * device's secret values. An incoming secret with "" whose local JSON value is
 * non-empty and that has no local entry yet gets that value copied into the
 * table (a teammate flipped it to secret, or the server scrub blanked it).
 * Local entries whose key no longer exists are dropped, except for scope
 * `global`, where they are this device's own globals. Runs inside the
 * caller's transaction.
 */
export function preserveLocalOnPull(
  db: LocalSqlDb,
  scope: LocalScope,
  scopeId: string,
  existingJson: string | null | undefined,
  incoming: unknown,
): void {
  const next = Array.isArray(incoming) ? (incoming as VariableRow[]) : [];
  const local = readLocalValues(db, scope, [scopeId]).get(scopeId) ?? new Map<string, string>();
  const before = new Map(parseVars(existingJson).map((v) => [v.key, v] as const));
  const upserts: Array<[string, string]> = [];
  const keys = new Set<string>();
  for (const v of next) {
    if (!v || typeof v.key !== 'string') continue;
    keys.add(v.key);
    if (v.secret !== true || (v.value ?? '') !== '' || local.has(v.key)) continue;
    const prev = before.get(v.key)?.value;
    if (typeof prev === 'string' && prev !== '') upserts.push([v.key, prev]);
  }
  const deletes = scope === 'global' ? [] : [...local.keys()].filter((k) => !keys.has(k));
  applyLocalPlan(db, scope, scopeId, { upserts, deletes });
}

/**
 * One-off job behind SECRETS_LOCAL_FLAG: copy every non-empty secret value of
 * environments and collections into the local table, in batches of
 * SECRETS_LOCAL_BATCH rows, each batch in a transaction. The JSON is left as
 * it is and nothing is marked dirty, so there is no push storm and a downgraded
 * build still sees its old values. Existing local entries win. Returns the
 * number of values copied.
 */
export function migrateSecretsToLocal(db: LocalSqlDb, batch = SECRETS_LOCAL_BATCH): number {
  const done = db.prepare(`SELECT value FROM app_state WHERE key = ?`).all(SECRETS_LOCAL_FLAG);
  if (done.length > 0) return 0;
  const ins = db.prepare(
    `INSERT OR IGNORE INTO variable_local_values (scope, scope_id, key, value, updated_at) VALUES (?, ?, ?, ?, ?)`,
  );
  const ts = Date.now();
  let copied = 0;
  for (const [scope, table] of [
    ['environment', 'environments'],
    ['collection', 'collections'],
  ] as const) {
    let after = '';
    const page = db.prepare(
      `SELECT id, variables FROM ${table}
       WHERE id > ? AND variables LIKE '%"secret":true%'
       ORDER BY id LIMIT ?`,
    );
    for (;;) {
      const rows = page.all(after, batch) as Array<{ id: string; variables: string }>;
      if (rows.length === 0) break;
      db.exec('BEGIN');
      try {
        for (const r of rows) {
          for (const v of parseVars(r.variables)) {
            if (v.secret === true && v.key && typeof v.value === 'string' && v.value !== '') {
              ins.run(scope, r.id, v.key, v.value, ts);
              copied += 1;
            }
          }
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      after = rows[rows.length - 1]!.id;
      if (rows.length < batch) break;
    }
  }
  db.prepare(`INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)`).run(SECRETS_LOCAL_FLAG, '1');
  return copied;
}

/**
 * Script writes (pm.environment.set / unset) against the shared variable list.
 * Values always go to the local table; the shared JSON only changes when a key
 * is created (added with "" as its shared value), removed, or re-enabled.
 */
export function planScriptWrites(
  shared: VariableRow[],
  changes: Record<string, string | null>,
): { shared: VariableRow[]; sharedChanged: boolean; upserts: Array<[string, string]>; deletes: string[] } {
  let next = shared.map((v) => ({ ...v }));
  let sharedChanged = false;
  const upserts: Array<[string, string]> = [];
  const deletes: string[] = [];
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      deletes.push(key);
      const before = next.length;
      next = next.filter((v) => v.key !== key);
      if (next.length !== before) sharedChanged = true;
      continue;
    }
    upserts.push([key, value]);
    const row = next.find((v) => v.key === key);
    if (!row) {
      next.push({ key, value: '', enabled: true });
      sharedChanged = true;
    } else if (row.enabled === false) {
      // A script writing a value means it wants the variable live.
      row.enabled = true;
      sharedChanged = true;
    }
  }
  return { shared: next, sharedChanged, upserts, deletes };
}

/**
 * Shared JSON + local-table changes for an incoming variable list (null when
 * the patch has no variables). `sameShared` = the shared form is unchanged, so
 * the caller must not write the synced row (no dirty=1): that keeps a
 * local-value-only edit allowed in viewer workspaces (F1-02 triggers).
 * Compared in shared form, so a row still holding a pre-F1-04 plaintext secret
 * is not rewritten just because this device's value changed.
 */
export function planLocalWrite(
  db: LocalSqlDb,
  scope: LocalScope,
  scopeId: string,
  existingJson: string,
  incoming: unknown,
): { plan: LocalWritePlan; json: string; sameShared: boolean } | null {
  if (incoming === undefined) return null;
  const vars = Array.isArray(incoming) ? (incoming as VariableRow[]) : [];
  const existingLocal = readLocalValues(db, scope, [scopeId]).get(scopeId) ?? new Map<string, string>();
  const existingVars = parseVars(existingJson);
  const previousSecretKeys = new Set(existingVars.filter((v) => v.secret === true).map((v) => v.key));
  const plan = planVariableWrite(vars, existingLocal, previousSecretKeys);
  return {
    plan,
    json: JSON.stringify(plan.shared),
    sameShared: sameVariables(toSharedVariables(existingVars), plan.shared),
  };
}

/**
 * Persist a script's pm.environment.set/unset. Values go to the local table
 * first (committed on their own, never dirty, allowed for viewers). The
 * environments row is written (dirty=1) only when a key is created, removed or
 * re-enabled; in a viewer workspace the F1-02 trigger refuses that write and
 * the local values are kept. Returns 'shared' when the synced row changed.
 */
export function applyScriptEnvWrites(
  db: LocalSqlDb,
  environmentId: string,
  changes: Record<string, string | null>,
  ts = Date.now(),
): 'none' | 'local' | 'shared' | 'read-only' {
  const row = db.prepare(`SELECT variables FROM environments WHERE id = ?`).all(environmentId)[0] as
    | { variables: string }
    | undefined;
  if (!row || Object.keys(changes).length === 0) return 'none';
  const plan = planScriptWrites(parseVars(row.variables), changes);
  // SAVEPOINT nests inside a caller's transaction and works at top level.
  db.exec('SAVEPOINT script_env_local');
  try {
    applyLocalPlan(db, 'environment', environmentId, plan, ts);
    db.exec('RELEASE script_env_local');
  } catch (e) {
    db.exec('ROLLBACK TO script_env_local');
    db.exec('RELEASE script_env_local');
    throw e;
  }
  if (!plan.sharedChanged) return 'local';
  try {
    db.prepare(`UPDATE environments SET variables = ?, dirty = 1, updated_at = ? WHERE id = ?`).run(
      JSON.stringify(plan.shared),
      ts,
      environmentId,
    );
  } catch (e) {
    if (isReadOnlyError(e)) return 'read-only';
    throw e;
  }
  return 'shared';
}

/** Copy a collection's local (secret) values to its duplicate. Existing rows win. */
export function copyCollectionLocalValues(db: LocalSqlDb, fromId: string, toId: string, ts: number): void {
  db.prepare(
    `INSERT OR IGNORE INTO variable_local_values (scope, scope_id, key, value, updated_at)
     SELECT scope, ?, key, value, ? FROM variable_local_values WHERE scope = 'collection' AND scope_id = ?`,
  ).run(toId, ts, fromId);
}
