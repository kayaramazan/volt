// F4-01: server change log (docs/decisions/F4.md). One entry per changed row
// per push, written in the push transaction. An entry holds only the previous
// values of the fields that changed; the value after is the next entry's
// `before` for that field, or the current row.
//
// The pure helpers (diff, size bound, coalescing, secret flips) are unit
// tested in change-log.test.ts; the DB helpers run inside the caller's
// transaction and are covered by test/change-history.test.ts.

import { isDeepStrictEqual } from 'node:util';
import { Prisma } from '@volt/db';
import type { ChangeOp, HistoryTable } from '@volt/shared';

type Tx = Prisma.TransactionClient;

/** Per-entry cap on `before` (JSON bytes). A field that would cross it is listed in `omitted`. */
export const CHANGE_BEFORE_MAX_BYTES = 256 * 1024;
/** Same author, same row, `update` within this window: one entry. */
export const COALESCE_WINDOW_MS = 10 * 60 * 1000;
/** Rows deleted per pruning call (end of push, history read). */
export const PRUNE_BATCH = 500;

/** Content columns of each table (Prisma field names). Bookkeeping columns never count. */
export const CONTENT_FIELDS: Record<HistoryTable, readonly string[]> = {
  collection: ['parentId', 'name', 'description', 'sortOrder', 'variables', 'auth', 'headers', 'mocks'],
  request: [
    'collectionId',
    'name',
    'method',
    'url',
    'headers',
    'queryParams',
    'pathVariables',
    'bodyType',
    'body',
    'auth',
    'preRequestScript',
    'postResponseScript',
    'description',
    'examples',
    'sortOrder',
  ],
  environment: ['name', 'sortOrder', 'variables'],
  globals: ['variables'],
  chain_board: ['name', 'board', 'folder'],
};

/** Columns a restore keeps from the current row (content only: never moves a row). */
export const POSITION_FIELDS: Record<HistoryTable, readonly string[]> = {
  collection: ['parentId', 'sortOrder'],
  request: ['collectionId', 'sortOrder'],
  environment: ['sortOrder'],
  globals: [],
  // UI-NAV-01: the group is organisation, not content: a restore never moves a chain between groups.
  chain_board: ['folder'],
};

const BOOKKEEPING = new Set(['revision', 'deletedAt', 'updatedBy', 'updatedAt', 'createdAt', 'id', 'workspaceId']);

export interface PendingEntry {
  table: HistoryTable;
  rowId: string;
  revision: bigint;
  op: ChangeOp;
  fields: string[];
  before: Record<string, unknown> | null;
  omitted: string[];
  /** Variable keys newly marked secret in this change (their old plaintext is purged). */
  flipped: string[];
}

type Row = Record<string, unknown>;

const jsonBytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v ?? null), 'utf8');

/**
 * Variable keys whose old plaintext must not outlive this change (F4 review M2, S9):
 * - every key that is secret in `next` and was not secret in `prev` (absent or
 *   non-secret, any value): an earlier entry may hold its plaintext even when
 *   the row just before this push had it blank or missing;
 * - when such a key exists, also every non-secret key with a value that this
 *   change removes (a rename to a new key marked secret cannot be linked to the
 *   old key, so the removed key's history is purged too; conservative).
 * Only earlier entries that hold a non-empty value for one of these keys are
 * purged (writeChangeEntries), so a brand-new secret costs nothing.
 */
export function secretFlips(prev: unknown, next: unknown): string[] {
  if (!Array.isArray(next)) return [];
  const prevList: unknown[] = Array.isArray(prev) ? prev : [];
  const isSecret = (v: Row) => Boolean(v.secret) && v.secret !== 'false';
  const rows = (list: unknown[]) =>
    list.filter((v): v is Row => !!v && typeof v === 'object' && typeof (v as Row).key === 'string');
  const prevSecret = new Set(rows(prevList).filter(isSecret).map((v) => v.key as string));
  const nextKeys = new Set(rows(next).map((v) => v.key as string));
  const out = new Set<string>();
  for (const v of rows(next)) if (isSecret(v) && !prevSecret.has(v.key as string)) out.add(v.key as string);
  if (out.size === 0) return [];
  for (const v of rows(prevList)) {
    if (!isSecret(v) && v.value !== '' && v.value != null && !nextKeys.has(v.key as string)) out.add(v.key as string);
  }
  return [...out];
}

/**
 * A restore never un-secrets a variable (F4 func M1): every key of `target`
 * that is secret in `current` stays secret with an empty value (each user's
 * value is local), whatever the restored version said.
 */
export function keepSecrets(target: unknown, current: unknown): unknown {
  if (!Array.isArray(target) || !Array.isArray(current)) return target;
  const isSecret = (v: Row) => Boolean(v.secret) && v.secret !== 'false';
  const secret = new Set(
    current
      .filter((v): v is Row => !!v && typeof v === 'object' && isSecret(v as Row))
      .map((v) => v.key as string),
  );
  if (secret.size === 0) return target;
  return target.map((v: unknown) =>
    v && typeof v === 'object' && secret.has((v as Row).key as string) ? { ...(v as Row), value: '', secret: true } : v,
  );
}

/** `variables` with the values of `keys` blanked (new array; input untouched). */
export function blankVariables(vars: unknown, keys: readonly string[]): unknown {
  if (!Array.isArray(vars) || keys.length === 0) return vars;
  const k = new Set(keys);
  return vars.map((v: unknown) =>
    v && typeof v === 'object' && k.has((v as Row).key as string) ? { ...(v as Row), value: '' } : v,
  );
}

/**
 * Keeps `before` under the byte cap: fields are taken in `fields` order and a
 * field that would cross the cap moves to `omitted` (its value is not restorable).
 */
export function boundBefore(
  before: Record<string, unknown>,
  fields: readonly string[],
  omitted: readonly string[],
  max = CHANGE_BEFORE_MAX_BYTES,
): { before: Record<string, unknown>; omitted: string[] } {
  const out: Record<string, unknown> = {};
  const om = new Set(omitted);
  let total = 2;
  for (const f of fields) {
    if (!(f in before)) continue;
    const size = jsonBytes(before[f]) + Buffer.byteLength(f, 'utf8') + 4;
    if (total + size > max) {
      om.add(f);
      continue;
    }
    total += size;
    out[f] = before[f];
  }
  return { before: out, omitted: [...om] };
}

/**
 * The entry a write produces, or null when nothing changed. `existing` and
 * `written` are stored values (already scrubbed), so a secret value never
 * reaches `before`. `written` holds the content columns the write set.
 */
export function entryFor(
  table: HistoryTable,
  existing: Row | null,
  written: Row,
  opts: { restore?: boolean } = {},
): Omit<PendingEntry, 'rowId' | 'revision'> | null {
  const keys = Object.keys(written).filter((k) => !BOOKKEEPING.has(k));
  if (!existing) {
    // Fresh create: before = null, every content field is "changed".
    return { table, op: opts.restore ? 'restore' : 'create', fields: keys, before: null, omitted: [], flipped: [] };
  }
  const fields: string[] = [];
  const before: Record<string, unknown> = {};
  for (const k of keys) {
    if (!isDeepStrictEqual(existing[k], written[k])) {
      fields.push(k);
      before[k] = existing[k] ?? null;
    }
  }
  const undelete = existing.deletedAt != null;
  if (fields.length === 0 && !undelete) return null;
  const flipped = fields.includes('variables') ? secretFlips(existing.variables, written.variables) : [];
  if (flipped.length) before.variables = blankVariables(before.variables, flipped);
  const bounded = boundBefore(before, fields, []);
  // An undelete is a (re)create whose `before` ({} when nothing else changed)
  // still lets older versions be rebuilt; a fresh create has before = null.
  const op: ChangeOp = opts.restore ? 'restore' : undelete ? 'create' : 'update';
  return { table, op, fields, before: bounded.before, omitted: bounded.omitted, flipped };
}

/** Entry for a soft delete of a live row (an already deleted row changes nothing). */
export function deleteEntryFor(
  table: HistoryTable,
  existing: Row,
): Omit<PendingEntry, 'rowId' | 'revision'> | null {
  if (existing.deletedAt != null) return null;
  return { table, op: 'delete', fields: [], before: null, omitted: [], flipped: [] };
}

export interface StoredEntry {
  fields: string[];
  before: Record<string, unknown> | null;
  omitted: string[];
}

/**
 * Coalesce a newer change into an older entry of the same author: fields
 * union, the older `before` (or older omission) wins per field.
 */
export function coalesce(older: StoredEntry, newer: Pick<PendingEntry, 'fields' | 'before' | 'omitted' | 'flipped'>): StoredEntry {
  const fields = [...older.fields];
  const before: Record<string, unknown> = { ...(older.before ?? {}) };
  const omitted = new Set(older.omitted);
  const known = new Set(older.fields);
  for (const f of newer.fields) {
    if (known.has(f)) continue;
    fields.push(f);
    if (newer.omitted.includes(f)) omitted.add(f);
    else if (newer.before && f in newer.before) before[f] = newer.before[f];
  }
  if (newer.flipped.length && 'variables' in before) {
    before.variables = blankVariables(before.variables, newer.flipped);
  }
  const bounded = boundBefore(before, fields, [...omitted]);
  return { fields, before: bounded.before, omitted: bounded.omitted };
}

/**
 * Several changes to one row inside one push: consecutive updates merge into
 * one entry (older before wins); any other op starts a new entry.
 */
export function mergeWithinPush(entries: PendingEntry[]): PendingEntry[] {
  const out: PendingEntry[] = [];
  const lastByRow = new Map<string, PendingEntry>();
  for (const e of entries) {
    const key = `${e.table}:${e.rowId}`;
    const prev = lastByRow.get(key);
    if (prev && prev.op === 'update' && e.op === 'update') {
      const merged = coalesce(prev, e);
      prev.fields = merged.fields;
      prev.before = merged.before;
      prev.omitted = merged.omitted;
      prev.flipped = [...new Set([...prev.flipped, ...e.flipped])];
      prev.revision = e.revision;
      continue;
    }
    const copy = { ...e };
    out.push(copy);
    lastByRow.set(key, copy);
  }
  return out;
}

const json = (v: Record<string, unknown> | null) =>
  v === null ? Prisma.DbNull : (v as Prisma.InputJsonValue);

/**
 * Write the push's entries (one batched lookup, one insert, one UPDATE per
 * coalesced entry, one bounded UPDATE per row with a secret flip). Runs at
 * the end of the push, under the workspace lock.
 */
export async function writeChangeEntries(
  tx: Tx,
  workspaceId: string,
  actorId: string,
  pending: PendingEntry[],
  now = new Date(),
): Promise<void> {
  if (pending.length === 0) return;
  const entries = mergeWithinPush(pending);

  // Latest entry of each row, with `before` only when it may be coalesced.
  const rowIds = [...new Set(entries.map((e) => e.rowId))];
  const windowStart = new Date(now.getTime() - COALESCE_WINDOW_MS);
  const latest = await tx.$queryRaw<
    Array<{ id: bigint; table: string; row_id: string; coalescible: boolean; fields: string[]; before: Record<string, unknown> | null; omitted: string[] | null }>
  >`
    SELECT DISTINCT ON (row_id) id, "table", row_id::text AS row_id,
      (actor_id = ${actorId}::uuid AND op = 'update' AND at >= ${windowStart}) AS coalescible,
      fields,
      CASE WHEN actor_id = ${actorId}::uuid AND op = 'update' AND at >= ${windowStart} THEN before END AS before,
      omitted
    FROM change_log
    WHERE workspace_id = ${workspaceId}::uuid AND row_id = ANY(${rowIds}::uuid[])
    ORDER BY row_id, revision DESC`;
  const latestByRow = new Map(latest.map((l) => [l.row_id, l]));

  const inserts: Prisma.ChangeLogCreateManyInput[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const l = latestByRow.get(e.rowId);
    // Only the first entry of a row in this push can extend an older entry.
    const first = !seen.has(e.rowId);
    seen.add(e.rowId);
    if (first && l && l.coalescible && l.table === e.table && e.op === 'update') {
      const merged = coalesce({ fields: l.fields, before: l.before, omitted: l.omitted ?? [] }, e);
      await tx.changeLog.update({
        where: { id: l.id },
        data: { fields: merged.fields, before: json(merged.before), omitted: merged.omitted, revision: e.revision, at: now },
      });
      continue;
    }
    inserts.push({
      workspaceId,
      table: e.table,
      rowId: e.rowId,
      revision: e.revision,
      op: e.op,
      actorId,
      at: now,
      fields: e.fields,
      before: json(e.before),
      omitted: e.omitted,
    });
  }
  if (inserts.length) await tx.changeLog.createMany({ data: inserts });

  // Flip to secret: earlier entries of the row lose `variables` from
  // `before` (listed in `omitted`), so the old plaintext does not outlive it.
  const flips = new Map<string, { revision: bigint; keys: Set<string> }>();
  for (const e of entries) {
    if (!e.flipped.length) continue;
    const f = flips.get(e.rowId) ?? { revision: e.revision, keys: new Set<string>() };
    f.revision = e.revision > f.revision ? e.revision : f.revision;
    e.flipped.forEach((k) => f.keys.add(k));
    flips.set(e.rowId, f);
  }
  for (const [rowId, { revision, keys }] of flips) {
    const keyList = [...keys];
    await tx.$executeRaw`
      UPDATE change_log
      SET before = before - 'variables',
          omitted = CASE WHEN 'variables' = ANY(coalesce(omitted, '{}')) THEN omitted
                         ELSE array_append(coalesce(omitted, '{}'), 'variables') END
      WHERE workspace_id = ${workspaceId}::uuid AND row_id = ${rowId}::uuid
        AND revision < ${revision} AND jsonb_exists(before, 'variables')
        AND jsonb_typeof(before -> 'variables') = 'array'
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(before -> 'variables') AS v
          WHERE v ->> 'key' = ANY(${keyList}::text[]) AND coalesce(v ->> 'value', '') <> '')`;
  }
}

/** Delete at most PRUNE_BATCH entries older than `cutoff` (index on workspace_id, at). */
export async function pruneChangeLog(db: Pick<Tx, '$executeRaw'>, workspaceId: string, cutoff: Date): Promise<number> {
  return db.$executeRaw`
    DELETE FROM change_log WHERE id IN (
      SELECT id FROM change_log
      WHERE workspace_id = ${workspaceId}::uuid AND at < ${cutoff}
      ORDER BY at LIMIT ${PRUNE_BATCH})`;
}

/** Start of the retention window. */
export function retentionCutoff(days: number, now = new Date()): Date {
  return new Date(now.getTime() - days * 86_400_000);
}
