// F1-04: each user's own variable values live in the desktop app's local-only
// `variable_local_values` table (same volt.db). The effective value of a
// variable is `local ?? shared`; for secrets the shared value is always "".
// One indexed query per scope per send. No keychain.

export type LocalScope = 'environment' | 'collection';

/** Minimal surface shared by better-sqlite3 and node:sqlite (tests). */
export interface LocalValuesDb {
  prepare(sql: string): { all(...params: unknown[]): unknown[] };
}

interface Row {
  id: string;
  variables: Array<{ key: string; value: string }>;
}

/**
 * Overlay this device's values onto the rows' variables. A database written
 * by a desktop build without the table (older app) is read as-is.
 */
export function applyLocalValues<T extends Row>(db: LocalValuesDb, scope: LocalScope, rows: T[]): T[] {
  if (rows.length === 0) return rows;
  let local: Array<{ scopeId: string; key: string; value: string }>;
  try {
    local = db
      .prepare(
        `SELECT scope_id AS scopeId, key, value FROM variable_local_values
         WHERE scope = ? AND scope_id IN (SELECT value FROM json_each(?))`,
      )
      .all(scope, JSON.stringify(rows.map((r) => r.id))) as typeof local;
  } catch (e) {
    if (/no such table/i.test((e as Error).message)) return rows;
    throw e;
  }
  if (local.length === 0) return rows;
  const byRow = new Map<string, Map<string, string>>();
  for (const l of local) {
    let m = byRow.get(l.scopeId);
    if (!m) byRow.set(l.scopeId, (m = new Map()));
    m.set(l.key, l.value);
  }
  return rows.map((r) => {
    const m = byRow.get(r.id);
    if (!m) return r;
    return { ...r, variables: r.variables.map((v) => (m.has(v.key) ? { ...v, value: m.get(v.key)! } : v)) };
  });
}
