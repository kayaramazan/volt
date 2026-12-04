// F5-01 secret check (docs/decisions/F5.md "Secrets"): the server never holds
// secret values, so the desktop checks a comment body against this user's own
// secret values for the workspace before posting.
//
// Secret keys come from the shared variable lists (environments, folders,
// workspace globals: `secret: true`), values from variable_local_values.
// Only values of at least MIN_SECRET_CHARS are tested, as a plain substring
// test on a body of at most 4,000 chars. Two indexed queries per table,
// bounded by LIMIT; runs only when a comment is posted or edited.
// No electron import: runs on node:sqlite in unit tests.

import { readLocalValues, type LocalScope, type LocalSqlDb } from '../db/variable-local';

export const MIN_SECRET_CHARS = 6;
/** Rows read per table: a workspace with more secret-bearing rows is checked on its first ones. */
const MAX_ROWS = 500;

const SCOPES: Array<{ scope: LocalScope; sql: string }> = [
  {
    scope: 'environment',
    sql: `SELECT id, variables FROM environments
          WHERE workspace_id = ? AND deleted_at IS NULL AND variables LIKE '%"secret":true%' LIMIT ${MAX_ROWS}`,
  },
  {
    scope: 'collection',
    sql: `SELECT id, variables FROM collections
          WHERE workspace_id = ? AND deleted_at IS NULL AND variables LIKE '%"secret":true%' LIMIT ${MAX_ROWS}`,
  },
  {
    scope: 'global',
    sql: `SELECT id, variables FROM workspace_globals
          WHERE workspace_id = ? AND deleted_at IS NULL AND variables LIKE '%"secret":true%' LIMIT ${MAX_ROWS}`,
  },
];

function secretKeys(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const e of v as Array<{ key?: unknown; secret?: unknown }>) {
      if (e && e.secret === true && typeof e.key === 'string' && e.key) out.push(e.key);
    }
    return out;
  } catch {
    return [];
  }
}

export interface SecretHit {
  key: string;
  value: string;
}

/** Secret variables of the workspace whose value (>= 6 chars) occurs in `body`. */
export function findSecretsInBody(db: LocalSqlDb, workspaceId: string, body: string): SecretHit[] {
  if (body.length < MIN_SECRET_CHARS) return [];
  const hits: SecretHit[] = [];
  const seen = new Set<string>();
  for (const { scope, sql } of SCOPES) {
    let rows: Array<{ id: string; variables: string }>;
    try {
      rows = db.prepare(sql).all(workspaceId) as Array<{ id: string; variables: string }>;
    } catch {
      continue; // table missing (workspace_globals before its DDL): nothing to check
    }
    if (rows.length === 0) continue;
    const local = readLocalValues(db, scope, rows.map((r) => r.id));
    for (const row of rows) {
      const values = local.get(row.id);
      if (!values) continue;
      for (const key of secretKeys(row.variables)) {
        const value = values.get(key);
        if (!value || value.length < MIN_SECRET_CHARS || !body.includes(value)) continue;
        const id = `${key}\u0000${value}`;
        if (seen.has(id)) continue;
        seen.add(id);
        hits.push({ key, value });
      }
    }
  }
  return hits;
}

/** The body with every hit's value replaced by {{key}}; longer values first so a value inside another is not cut. */
export function redactSecrets(body: string, hits: SecretHit[]): string {
  let out = body;
  for (const h of [...hits].sort((a, b) => b.value.length - a.value.length)) {
    out = out.split(h.value).join(`{{${h.key}}}`);
  }
  return out;
}
