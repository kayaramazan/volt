import { z } from 'zod';

// F6-03 fork and merge (docs/decisions/F6.md, F6b). A fork is a server-side
// copy of a collection subtree into another team workspace of the same
// company; merge is a 3-way compare by field-group hash. The groups below are
// the F4-04 request groups (moved here from the desktop) plus `place`, and the
// collection groups. Hashing is pure JS (no node:crypto) so the desktop and the
// backend compute identical values.

const uuid = z.string().uuid();

// ─────────────────────────────────────────────────────────
// Caps
// ─────────────────────────────────────────────────────────

/** Rows (folders + requests) one fork copy may hold. */
export const FORK_MAX_ROWS = 2_000;
/** Forks per source workspace. */
export const FORK_MAX_PER_WORKSPACE = 20;
/** Changed rows one merge may touch (and one preview lists). */
export const MERGE_MAX_ROWS = 500;
/** Forks listed per workspace (as source and as fork side together). */
export const FORK_LIST_MAX = 100;
/** Resolutions one merge may carry. */
export const MERGE_MAX_RESOLUTIONS = 5_000;

// ─────────────────────────────────────────────────────────
// Field groups
// ─────────────────────────────────────────────────────────

/** F4-04 request groups, in display order. `address` keeps the URL and its tables together. */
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

/** Request groups used by merge: the F4 ten plus `place` (folder and order). */
export const FORK_REQUEST_GROUPS = {
  ...REQUEST_FIELD_GROUPS,
  place: ['collectionId', 'sortOrder'],
} as const;

/** Collection (folder) groups used by merge. `place` = parent folder and order. */
export const COLLECTION_FIELD_GROUPS = {
  name: ['name'],
  description: ['description'],
  variables: ['variables'],
  auth: ['auth'],
  headers: ['headers'],
  mocks: ['mocks'],
  place: ['parentId', 'sortOrder'],
} as const;

export const ForkTable = z.enum(['collection', 'request']);
export type ForkTable = z.infer<typeof ForkTable>;

export const FORK_GROUPS = {
  request: FORK_REQUEST_GROUPS,
  collection: COLLECTION_FIELD_GROUPS,
} as const satisfies Record<ForkTable, Record<string, readonly string[]>>;

export const forkGroupNames = (table: ForkTable): string[] => Object.keys(FORK_GROUPS[table]);

/** Pseudo group of a delete-versus-change conflict (resolution `group`). */
export const FORK_ROW_GROUP = '_row' as const;

/** JSON with object keys sorted (Postgres jsonb reorders keys). Strings are JSON-escaped. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK64 = 0xffffffffffffffffn;

/** Stable 8-byte hash (FNV-1a 64) of a string, as 16 lowercase hex chars. */
export function groupHash(text: string): string {
  let h = FNV_OFFSET;
  for (const b of new TextEncoder().encode(text)) {
    h ^= BigInt(b);
    h = (h * FNV_PRIME) & MASK64;
  }
  return h.toString(16).padStart(16, '0');
}

/** Hash of one group of a row whose columns hold parsed values (not JSON strings). */
export function hashGroup(table: ForkTable, row: Record<string, unknown>, group: string): string {
  const cols = (FORK_GROUPS[table] as Record<string, readonly string[]>)[group] ?? [];
  return groupHash(cols.map((c) => canonicalJson(row[c])).join('\u0000'));
}

/** Hash of every group of a row. */
export function hashGroups(table: ForkTable, row: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const g of forkGroupNames(table)) out[g] = hashGroup(table, row, g);
  return out;
}

// ─────────────────────────────────────────────────────────
// API
// ─────────────────────────────────────────────────────────

/**
 * `POST /sync/forks`. `forkId` (optional) makes a retry idempotent: the same id
 * with the same arguments returns the fork already made. Without it the server
 * generates one.
 */
export const ForkCreateInput = z.object({
  sourceWorkspaceId: uuid,
  collectionId: uuid,
  targetWorkspaceId: uuid,
  forkId: uuid.optional(),
});
export type ForkCreateInput = z.infer<typeof ForkCreateInput>;

export const ForkView = z.object({
  id: uuid,
  /** null = the source workspace was hard-deleted. */
  sourceWorkspaceId: uuid.nullable(),
  sourceCollectionId: uuid,
  forkWorkspaceId: uuid,
  forkCollectionId: uuid,
  /** Names; null when the caller has no access to that workspace (or it is gone). */
  sourceWorkspaceName: z.string().nullable(),
  forkWorkspaceName: z.string().nullable(),
  /** Current name of the fork's root folder. */
  name: z.string().nullable(),
  /** The source is gone (workspace or root folder deleted): merge is refused. */
  detached: z.boolean(),
  createdAt: z.string(),
  lastSyncedAt: z.string(),
});
export type ForkView = z.infer<typeof ForkView>;

export const ForkList = z.object({ items: z.array(ForkView) });
export type ForkList = z.infer<typeof ForkList>;

/** `GET /sync/forks/:id`: the fork plus how far apart the two sides are. */
export const ForkStatus = ForkView.extend({
  /** Rows changed on the source side (or added there) that the fork has not taken. */
  behind: z.number().int(),
  /** Rows changed on the fork side (or added there) that the source has not taken. */
  ahead: z.number().int(),
  /** Rows changed on both sides to different values (or delete versus change). */
  conflicts: z.number().int(),
});
export type ForkStatus = z.infer<typeof ForkStatus>;

export const ForkDirection = z.enum(['toSource', 'fromSource']);
export type ForkDirection = z.infer<typeof ForkDirection>;

/**
 * `scopeCollectionId` (preview, diff, merge): a folder inside the fork root,
 * given as its source-side id, its fork-side id, or a preview row id. Only
 * rows in that subtree are compared and merged. Omitted = the whole fork.
 */
export const ForkPreviewInput = z.object({ direction: ForkDirection, scopeCollectionId: uuid.optional() });
export type ForkPreviewInput = z.infer<typeof ForkPreviewInput>;

export const ForkRowStatus = z.enum(['added', 'changed', 'deleted', 'conflict']);
export type ForkRowStatus = z.infer<typeof ForkRowStatus>;

export const ForkPreviewRow = z.object({
  /** The pair key: the row's id on the source side (a derived id for a row that exists only on the fork). Use it in diff and resolutions. */
  rowId: uuid,
  table: ForkTable,
  name: z.string(),
  status: ForkRowStatus,
  /** Groups the merge will apply to the target. */
  groups: z.array(z.string()),
  /** Groups (or `_row`) that need a pick before the merge may run. */
  conflicts: z.array(z.string()),
});
export type ForkPreviewRow = z.infer<typeof ForkPreviewRow>;

export const ForkSubfolderCount = z.object({ rowId: uuid, name: z.string(), count: z.number().int() });
export type ForkSubfolderCount = z.infer<typeof ForkSubfolderCount>;

export const ForkPreview = z.object({
  direction: ForkDirection,
  /** Send both back to `merge`; a move on either side answers 409 MERGE_STALE. */
  sourceRevision: z.string(),
  forkRevision: z.string(),
  /** First MERGE_MAX_ROWS changed rows (folders first, then by name). */
  rows: z.array(ForkPreviewRow),
  /** Changed rows in all. Over MERGE_MAX_ROWS the merge answers 422 MERGE_TOO_LARGE. */
  total: z.number().int(),
  tooLarge: z.boolean(),
  /** Conflict groups in all (every one needs a resolution). */
  conflictCount: z.number().int(),
  /** When `tooLarge`: the top-level subfolders (of the scope, or the fork root) with their changed-row counts, largest first, at most 50. `rowId` = the scope root itself for rows directly inside it. */
  subfolders: z.array(ForkSubfolderCount).optional(),
});
export type ForkPreview = z.infer<typeof ForkPreview>;

export const ForkDiffQuery = z.object({ rowId: uuid, scopeCollectionId: uuid.optional() });
export type ForkDiffQuery = z.infer<typeof ForkDiffQuery>;

export const ForkDiffGroup = z.object({
  group: z.string(),
  /** Column values of this group on each side (parsed JSON). */
  source: z.record(z.unknown()),
  fork: z.record(z.unknown()),
});
export type ForkDiffGroup = z.infer<typeof ForkDiffGroup>;

export const ForkDiff = z.object({
  rowId: uuid,
  table: ForkTable,
  name: z.string(),
  /** Conflicting groups only. */
  groups: z.array(ForkDiffGroup),
  /** Delete versus change: which side deleted the row. */
  deletedOn: z.enum(['source', 'fork']).nullable(),
});
export type ForkDiff = z.infer<typeof ForkDiff>;

export const ForkResolution = z.object({
  rowId: uuid,
  /** A group name, or `_row` for delete versus change. */
  group: z.string().min(1).max(40),
  /** Which side's state wins. */
  pick: z.enum(['fork', 'source']),
});
export type ForkResolution = z.infer<typeof ForkResolution>;

export const ForkMergeInput = z.object({
  direction: ForkDirection,
  sourceRevision: z.string().regex(/^\d{1,19}$/),
  forkRevision: z.string().regex(/^\d{1,19}$/),
  resolutions: z.array(ForkResolution).max(MERGE_MAX_RESOLUTIONS).default([]),
  /** See ForkPreviewInput. Send the same scope as the preview. */
  scopeCollectionId: uuid.optional(),
});
export type ForkMergeInput = z.input<typeof ForkMergeInput>;

export const ForkMergeOutput = z.object({
  added: z.number().int(),
  changed: z.number().int(),
  deleted: z.number().int(),
  /** Revisions of both workspaces after the merge (pull the target workspace). */
  sourceRevision: z.string(),
  forkRevision: z.string(),
});
export type ForkMergeOutput = z.infer<typeof ForkMergeOutput>;
