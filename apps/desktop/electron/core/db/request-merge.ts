// F4-04: field-level merge for requests (docs/decisions/F4.md "F4-04").
//
// The merge runs on the desktop during the 409 pull, with no protocol change.
// `api_requests.dirty_fields` records which field groups this device changed
// since the row was last clean:
//   - NULL: the whole row (old dirty rows, creates, moves, imports, deletes);
//   - JSON object { group: baseHash }: only these groups. `baseHash` is a hash
//     of the group's value before this device first changed it (or the last
//     pulled value), so a pull can tell "the teammate changed this group too"
//     (overlap) from "only I changed it". A bare JSON array of group names
//     (the note's minimal form) is also read: its groups have no known base.
// A pulled upsert onto a dirty row with a list takes the teammate's value for
// every group not in the list and keeps the local value for the rest. Same
// group changed on both sides: the later push (ours) wins; the teammate's
// value is returned so the engine can keep it in the local conflict list.
//
// Also the F4 local migration (dirty_fields, and the "last edited by" columns
// filled from the pull). Kept free of Electron/better-sqlite3 imports so tests
// run it against Node's built-in SQLite. No timer, no cache: at most 10 group
// comparisons per pulled dirty row.

import type { ReadOnlyDb } from './readonly';

/** Field groups, in display order. `address` keeps the URL and its tables together. */
export const REQUEST_FIELD_GROUPS = {
  name: ['name'],
  method: ['method'],
  address: ['url', 'queryParams', 'pathVariables'],
  headers: ['headers'],
  body: ['bodyType', 'body'],
  auth: ['auth'],
  preRequestScript: ['preRequestScript'],
  postResponseScript: ['postResponseScript'],
  description: ['description'],
  examples: ['examples'],
} as const;

export type RequestFieldGroup = keyof typeof REQUEST_FIELD_GROUPS;
export const REQUEST_GROUP_NAMES = Object.keys(REQUEST_FIELD_GROUPS) as RequestFieldGroup[];

/** Columns of a request row the merge reads and writes (stored form: JSON columns are strings). */
export interface RequestCols {
  name: string;
  method: string;
  url: string;
  queryParams: string;
  pathVariables: string;
  headers: string;
  bodyType: string;
  body: string;
  auth: string;
  preRequestScript: string;
  postResponseScript: string;
  description: string;
  examples: string;
}

const JSON_COLS = new Set(['queryParams', 'pathVariables', 'headers', 'body', 'auth', 'examples']);

/** Map of dirty groups to their base hash ('' = base unknown). null = whole row. */
export type DirtyFields = Partial<Record<RequestFieldGroup, string>> | null;

export function parseDirtyFields(raw: string | null | undefined): DirtyFields {
  if (raw == null || raw === '') return null;
  try {
    const v = JSON.parse(raw) as unknown;
    const out: Partial<Record<RequestFieldGroup, string>> = {};
    if (Array.isArray(v)) {
      for (const g of v) if (isGroup(g)) out[g] = '';
      return out;
    }
    if (v && typeof v === 'object') {
      for (const [g, h] of Object.entries(v as Record<string, unknown>)) {
        if (isGroup(g)) out[g] = typeof h === 'string' ? h : '';
      }
      return out;
    }
  } catch {
    /* unreadable: whole row */
  }
  return null;
}

export function serializeDirtyFields(d: DirtyFields): string | null {
  return d === null ? null : JSON.stringify(d);
}

function isGroup(g: unknown): g is RequestFieldGroup {
  return typeof g === 'string' && Object.prototype.hasOwnProperty.call(REQUEST_FIELD_GROUPS, g);
}

/** JSON with object keys sorted: Postgres jsonb reorders keys, so stored strings can differ for equal values. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

function canonicalCol(col: string, stored: string): string {
  if (!JSON_COLS.has(col)) return JSON.stringify(stored ?? '');
  try {
    return canonical(JSON.parse(stored));
  } catch {
    return JSON.stringify(stored);
  }
}

/** Canonical value of one group (stable across key order). */
export function groupValue(row: RequestCols, group: RequestFieldGroup): string {
  return REQUEST_FIELD_GROUPS[group].map((c) => canonicalCol(c, row[c as keyof RequestCols])).join('\u0000');
}

/**
 * 64-bit hash of a group's value, 16 hex: two independent 32-bit lanes in one
 * pass (FNV-1a, and a multiply-xorshift lane with another prime and offset). Tells "changed" from
 * "unchanged"; never stored as content. Bases written before F4-review DS1 are
 * 8-hex FNV values: they never equal a new hash, so such a group simply takes
 * the overlap path (ours kept, theirs recorded) instead of being dropped.
 */
export function hashGroup(row: RequestCols, group: RequestFieldGroup): string {
  const s = groupValue(row, group);
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** The 32-bit FNV-1a base written before DS1 (8 hex), still on rows dirty at upgrade. */
export function legacyHashGroup(row: RequestCols, group: RequestFieldGroup): string {
  const s = groupValue(row, group);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** True when `row`'s group still has the value `base` was taken from ('' = unknown: never). */
function matchesBase(row: RequestCols, group: RequestFieldGroup, base: string): boolean {
  if (base === '') return false;
  return (base.length === 8 ? legacyHashGroup(row, group) : hashGroup(row, group)) === base;
}

/** Hash of every group (the values a push sends), for the ack's rebase. */
export function groupHashes(row: RequestCols): Record<RequestFieldGroup, string> {
  const out = {} as Record<RequestFieldGroup, string>;
  for (const g of REQUEST_GROUP_NAMES) out[g] = hashGroup(row, g);
  return out;
}

/**
 * dirty_fields after a push whose ack found the row edited meanwhile
 * (F4-review DM1). The server now holds the sent values, so they are the base
 * of every listed group: a group still equal to what was sent has nothing of
 * ours left to push and leaves the list; any other group gets the sent value
 * as its base. NULL (whole row) stays NULL.
 */
export function rebaseDirtyFields(
  current: DirtyFields,
  row: RequestCols,
  sent: Partial<Record<RequestFieldGroup, string>>,
): DirtyFields {
  if (current === null) return null;
  const out: Partial<Record<RequestFieldGroup, string>> = {};
  for (const g of REQUEST_GROUP_NAMES) {
    if (!(g in current)) continue;
    const base = sent[g];
    if (base === undefined) {
      out[g] = current[g] ?? '';
      continue;
    }
    if (hashGroup(row, g) !== base) out[g] = base;
  }
  return out;
}

/** Groups whose stored value differs between two versions of a row. */
export function changedGroups(before: RequestCols, after: RequestCols): RequestFieldGroup[] {
  return REQUEST_GROUP_NAMES.filter((g) =>
    REQUEST_FIELD_GROUPS[g].some((c) => before[c as keyof RequestCols] !== after[c as keyof RequestCols]),
  ).filter((g) => groupValue(before, g) !== groupValue(after, g));
}

/**
 * dirty_fields after a local edit (updateRequest). A clean row starts a new
 * list; a dirty row with NULL stays NULL (whole row); otherwise the changed
 * groups are added with the value they had before the edit as their base.
 */
export function nextDirtyFields(
  wasDirty: boolean,
  current: DirtyFields,
  before: RequestCols,
  changed: readonly RequestFieldGroup[],
): DirtyFields {
  if (wasDirty && current === null) return null;
  const out: Partial<Record<RequestFieldGroup, string>> = wasDirty && current ? { ...current } : {};
  for (const g of changed) if (!(g in out)) out[g] = hashGroup(before, g);
  return out;
}

export interface MergePlan {
  /** Values to write for the content groups (merged). */
  cols: RequestCols;
  /** dirty_fields after the merge (base hashes moved to the pulled values). */
  dirtyFields: Partial<Record<RequestFieldGroup, string>>;
  /** Groups taken from the teammate's row. */
  fromRemote: RequestFieldGroup[];
  /** Groups both sides changed: ours kept, the teammate's value overwritten. */
  overlap: RequestFieldGroup[];
}

/**
 * Merge a pulled row (`remote`, already in stored form) onto a dirty local
 * row with a group list. Groups not in the list take the remote value. A group
 * in the list keeps the local value; it is an overlap when the remote value
 * differs from both the local value and the base this device started from
 * (a base of '' is unknown: any difference counts).
 */
export function planRequestMerge(local: RequestCols, remote: RequestCols, dirty: Partial<Record<RequestFieldGroup, string>>): MergePlan {
  const cols = { ...local };
  const fromRemote: RequestFieldGroup[] = [];
  const overlap: RequestFieldGroup[] = [];
  const nextDirty: Partial<Record<RequestFieldGroup, string>> = {};
  for (const g of REQUEST_GROUP_NAMES) {
    const remoteVal = groupValue(remote, g);
    if (!(g in dirty)) {
      if (remoteVal !== groupValue(local, g)) fromRemote.push(g);
      for (const c of REQUEST_FIELD_GROUPS[g]) (cols as Record<string, string>)[c] = remote[c as keyof RequestCols];
      continue;
    }
    const remoteHash = hashGroup(remote, g);
    const base = dirty[g] ?? '';
    // Edited and then put back: nothing of ours to keep, take theirs.
    if (matchesBase(local, g, base)) {
      if (remoteVal !== groupValue(local, g)) fromRemote.push(g);
      for (const c of REQUEST_FIELD_GROUPS[g]) (cols as Record<string, string>)[c] = remote[c as keyof RequestCols];
      continue;
    }
    if (remoteVal !== groupValue(local, g) && !matchesBase(remote, g, base)) overlap.push(g);
    // The pulled value is the new base: a later pull compares against it.
    nextDirty[g] = remoteHash;
  }
  return { cols, dirtyFields: nextDirty, fromRemote, overlap };
}

/** The teammate's values of the overlapping groups (parsed), for the conflict record. */
export function overlapValues(remote: RequestCols, groups: readonly RequestFieldGroup[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const g of groups) {
    for (const c of REQUEST_FIELD_GROUPS[g]) {
      const v = remote[c as keyof RequestCols];
      if (JSON_COLS.has(c)) {
        try {
          out[c] = JSON.parse(v);
        } catch {
          out[c] = v;
        }
      } else {
        out[c] = v;
      }
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────
// Local migration
// ─────────────────────────────────────────────────────────

/**
 * F4 local migration, one transaction, rerunnable:
 *   - api_requests.dirty_fields TEXT NULL (F4-04);
 *   - api_requests / collections: updated_by, updated_by_name, edited_at
 *     ("Last edited by", filled from the pull and our own push acks; F4-02).
 * All nullable, no backfill: existing rows read as "whole row" / "no data".
 * Down: the columns can stay (an older desktop ignores them).
 */
export function migrateChangeHistory(db: ReadOnlyDb): void {
  db.exec('BEGIN');
  try {
    const add = (table: string, col: string, type: string) => {
      const cols = db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    };
    add('api_requests', 'dirty_fields', 'TEXT');
    for (const table of ['api_requests', 'collections']) {
      add(table, 'updated_by', 'TEXT');
      add(table, 'updated_by_name', 'TEXT');
      add(table, 'edited_at', 'INTEGER');
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Server `updatedAt` (ISO string or epoch ms) -> epoch ms, or null. */
export function editedAtFrom(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}
