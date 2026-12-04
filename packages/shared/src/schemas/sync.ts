import { z } from 'zod';

import { Variable } from './workspace';
import { SseCommentsEvent, SseHelloEvent, SseNotifyEvent, SsePresenceEvent, SsePresenceSnapshotEvent } from './collab';

const uuid = z.string().uuid();

// Each syncable table is identified by a small enum. Keeps the sync engine
// table-agnostic and the wire format compact.
// F3-00: `globals` and `chain_board` sync through the descriptor registry on
// both sides (docs/decisions/F3.md); the first four keep hand-written code.
export const SyncTable = z.enum(['collection', 'request', 'environment', 'history', 'globals', 'chain_board']);
export type SyncTable = z.infer<typeof SyncTable>;

/** What a pull without `tables` returns (exactly what pre-F3 desktops get). */
export const LEGACY_SYNC_TABLES = ['collection', 'request', 'environment'] as const;

/**
 * Sync protocol version this backend speaks (pull `syncVersion`). A backend
 * that omits it counts as 1; the desktop sends registry tables only at >= 3.
 */
export const SYNC_VERSION = 4;

/** F6-02: the desktop honours a collection's `editors` only from a backend at this version or newer. */
export const FOLDER_ACL_MIN_SERVER = 4;

/** F3-03: the desktop sends a collection's `mocks` only to a backend at this version or newer. */
export const MOCKS_MIN_SERVER = 3;

// ─────────────────────────────────────────────────────────
// F3-01: per-workspace globals (one row per workspace, rowId = workspaceId)
// ─────────────────────────────────────────────────────────

export const GLOBALS_MAX_VARIABLES = 500;
export const GLOBALS_MAX_BYTES = 256 * 1024;

const jsonBytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/**
 * Wire payload of a `globals` upsert. `variables` may be absent (keep the
 * stored list); secret values are blanked by the server scrub.
 */
export const WorkspaceGlobalsData = z
  .object({
    id: uuid.optional(),
    variables: z.array(Variable).max(GLOBALS_MAX_VARIABLES).optional(),
  })
  .refine((d) => d.variables === undefined || jsonBytes(d.variables) <= GLOBALS_MAX_BYTES, {
    message: `Globals are larger than ${GLOBALS_MAX_BYTES / 1024} KB.`,
    path: ['variables'],
  });
export type WorkspaceGlobalsData = z.infer<typeof WorkspaceGlobalsData>;

// A change is either an upsert (with full row payload) or a delete (just the id).
// The shape of `data` depends on the table; we validate it on the server
// after dispatching by table.
export const SyncChange = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('upsert'),
    table: SyncTable,
    rowId: uuid,
    data: z.record(z.unknown()), // server-side per-table validators handle the shape
  }),
  z.object({
    op: z.literal('delete'),
    table: SyncTable,
    rowId: uuid,
  }),
]);
export type SyncChange = z.infer<typeof SyncChange>;

// ─────────────────────────────────────────────────────────
// Push
// ─────────────────────────────────────────────────────────

// Push size limits (docs/decisions/F0.5.md, P-01). The client splits a large
// dirty set into chunks of at most PUSH_CHUNK_MAX_CHANGES changes and
// PUSH_CHUNK_MAX_BYTES of serialized changes; the server accepts JSON bodies
// up to SYNC_PUSH_BODY_LIMIT_BYTES. A single change larger than
// PUSH_SINGLE_CHANGE_MAX_BYTES can never fit and is not sent.
export const PUSH_CHUNK_MAX_CHANGES = 200;
export const PUSH_CHUNK_MAX_BYTES = 1024 * 1024;
export const SYNC_PUSH_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
export const PUSH_SINGLE_CHANGE_MAX_BYTES = Math.floor(1.9 * 1024 * 1024);
// Hard cap per push request. Stays 500 so older clients keep working.
export const PUSH_MAX_CHANGES = 500;

export const SyncPushInput = z.object({
  workspaceId: uuid,
  // The revision the client last saw. If this is stale, server returns 409.
  baseRevision: z.string(), // bigint as string to survive JSON
  // Batched changes — usually 1-20, capped at PUSH_MAX_CHANGES.
  changes: z.array(SyncChange).min(1).max(PUSH_MAX_CHANGES),
  // F8-03: the client handles per-row plan refusals. The server then applies
  // the rest of the batch and lists refused rows in `refused` instead of
  // failing the push. Omitted by older desktops.
  refusals: z.boolean().optional(),
});
export type SyncPushInput = z.infer<typeof SyncPushInput>;

/** Plan limit keys a sync push can hit (subset of PlanLimitKey). */
export const SyncRowLimitKey = z.enum(['requestsPerWorkspace', 'chainBoardsPerWorkspace', 'mocksPerCollection']);
export type SyncRowLimitKey = z.infer<typeof SyncRowLimitKey>;

/** F6-02: a write refused because the folder is read-only for the caller. */
export const FOLDER_READ_ONLY_LIMIT = 'folderReadOnly' as const;

export const SyncRefusedRow = z.object({
  table: SyncTable,
  rowId: uuid,
  limit: z.union([SyncRowLimitKey, z.literal(FOLDER_READ_ONLY_LIMIT)]),
  max: z.number(),
  plan: z.string(),
  /** `folderReadOnly` only: the server's current row (wire shape of a pull
   *  change, `editors` included) so the desktop can apply it after recording
   *  the conflict. Absent when `deleted` is true. */
  current: z.record(z.unknown()).optional(),
  /** `folderReadOnly` only: the row is gone on the server. */
  deleted: z.boolean().optional(),
});
export type SyncRefusedRow = z.infer<typeof SyncRefusedRow>;

// Each applied change gets a new revision number assigned by the server.
export const SyncPushOutput = z.object({
  newRevision: z.string(), // the workspace's new currentRevision
  applied: z.array(
    z.object({
      table: SyncTable,
      rowId: uuid,
      revision: z.string(),
    }),
  ),
  // F8-03: rows refused by a plan limit (only when the push sent
  // `refusals: true`). Refused rows are not in `applied`. A refused
  // `collection` row was applied without its `mocks` growth.
  refused: z.array(SyncRefusedRow).optional(),
});
export type SyncPushOutput = z.infer<typeof SyncPushOutput>;

// 409 conflict response — client must pull then retry.
export const SyncPushConflict = z.object({
  error: z.literal('REVISION_CONFLICT'),
  workspaceId: uuid,
  baseRevision: z.string(),
  currentRevision: z.string(),
});
export type SyncPushConflict = z.infer<typeof SyncPushConflict>;

// ─────────────────────────────────────────────────────────
// Pull
// ─────────────────────────────────────────────────────────

export const SyncPullInput = z.object({
  workspaceId: uuid,
  // Return changes with revision > since.
  since: z.string(),
  // F3-00: comma-separated SyncTable list. Omitted = the legacy three only.
  tables: z
    .string()
    .max(200)
    .optional()
    .transform((s) => (s === undefined ? undefined : s.split(',').map((t) => t.trim()).filter(Boolean)))
    .pipe(z.array(SyncTable).max(10).optional()),
});
export type SyncPullInput = z.infer<typeof SyncPullInput>;

// ─────────────────────────────────────────────────────────
// F4: change history (docs/decisions/F4.md)
// ─────────────────────────────────────────────────────────

/** Tables with server change history: every SyncTable except `history`. */
export const HistoryTable = z.enum(['collection', 'request', 'environment', 'globals', 'chain_board']);
export type HistoryTable = z.infer<typeof HistoryTable>;

export const ChangeOp = z.enum(['create', 'update', 'delete', 'restore']);
export type ChangeOp = z.infer<typeof ChangeOp>;

/** Entries per history page (newest first). */
export const HISTORY_PAGE_SIZE = 50;
/** Field values in the entry detail are cut to this many bytes of JSON unless `full` is asked. */
export const HISTORY_FIELD_PREVIEW_BYTES = 20 * 1024;
/** Name shown for an author whose account was deleted. */
export const DELETED_USER_NAME = 'Deleted user';

/** Who made a change. `deleted`: the account no longer exists. */
export const HistoryActor = z.object({
  id: uuid,
  name: z.string(),
  deleted: z.literal(true).optional(),
});
export type HistoryActor = z.infer<typeof HistoryActor>;

const revisionStr = z.string().regex(/^\d{1,19}$/);

export const ChangeLogEntry = z.object({
  /** Revision this change produced; also the page cursor. */
  revision: z.string(),
  op: ChangeOp,
  /** Changed field names (server column names, camelCase). */
  fields: z.array(z.string()),
  /** Fields whose previous value is not stored (over the size cap or purged). */
  omitted: z.array(z.string()),
  actor: HistoryActor.nullable(),
  at: z.string(),
});
export type ChangeLogEntry = z.infer<typeof ChangeLogEntry>;

export const ChangeHistoryInput = z.object({
  workspaceId: uuid,
  table: HistoryTable,
  rowId: uuid,
  /** `nextCursor` of the previous page; entries with a lower revision follow. */
  cursor: revisionStr.optional(),
});
export type ChangeHistoryInput = z.infer<typeof ChangeHistoryInput>;

export const ChangeHistoryPage = z.object({
  /** From the row's `updated_by` / `updated_at`; null before F4 or for unknown rows. */
  lastEditedBy: HistoryActor.nullable(),
  lastEditedAt: z.string().nullable(),
  /** The plan's `changeHistoryDays` (grace keeps the paid value). */
  retentionDays: z.number().int(),
  plan: z.string(),
  accountKind: z.enum(['user', 'org', 'team']),
  entries: z.array(ChangeLogEntry),
  nextCursor: z.string().nullable(),
});
export type ChangeHistoryPage = z.infer<typeof ChangeHistoryPage>;

export const ChangeEntryInput = z.object({
  workspaceId: uuid,
  table: HistoryTable,
  rowId: uuid,
  revision: revisionStr,
  /** 'Show all': no per-field preview cap. */
  full: z
    .union([z.boolean(), z.enum(['1', 'true', '0', 'false'])])
    .optional()
    .transform((v) => v === true || v === '1' || v === 'true'),
});
export type ChangeEntryInput = z.input<typeof ChangeEntryInput>;

export const ChangeEntryDetail = z.object({
  entry: ChangeLogEntry,
  /** Values before this change; null on create. */
  before: z.record(z.unknown()).nullable(),
  /** Values right after this change; null on delete. */
  after: z.record(z.unknown()).nullable(),
  /** Paths like 'before.body' whose value is the first 20 KB of its JSON text (a string). */
  truncated: z.array(z.string()),
  /** Fields whose value is not stored (size cap or flip-to-secret purge). */
  unavailable: z.array(z.string()),
});
export type ChangeEntryDetail = z.infer<typeof ChangeEntryDetail>;

export const RestoreRowInput = z.object({
  workspaceId: uuid,
  table: HistoryTable,
  rowId: uuid,
  /** Restore the row's content as of this revision. */
  asOf: revisionStr,
  /** The row revision the client last saw: 409 HISTORY_STALE when it moved. */
  expectedRevision: revisionStr.optional(),
});
export type RestoreRowInput = z.infer<typeof RestoreRowInput>;

/** F4: last writer of a pulled row (absent from older backends). */
const rowEditMeta = {
  updatedBy: HistoryActor.nullable().optional(),
  updatedAt: z.string().optional(),
};

// A "fetched" change includes the new revision and full row state.
export const FetchedChange = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('upsert'),
    table: SyncTable,
    rowId: uuid,
    revision: z.string(),
    data: z.record(z.unknown()),
    ...rowEditMeta,
  }),
  z.object({
    op: z.literal('delete'),
    table: SyncTable,
    rowId: uuid,
    revision: z.string(),
    ...rowEditMeta,
  }),
]);
export type FetchedChange = z.infer<typeof FetchedChange>;

export const SyncPullOutput = z.object({
  currentRevision: z.string(),
  changes: z.array(FetchedChange),
  // F3-00: protocol version (SYNC_VERSION). Absent from older backends = 1.
  syncVersion: z.number().int().optional(),
});
export type SyncPullOutput = z.infer<typeof SyncPullOutput>;

// ─────────────────────────────────────────────────────────
// SSE event payloads
// ─────────────────────────────────────────────────────────

// Events sent over SSE for real-time push:
// - "change" — a workspace had a new push, client should pull
// - "heartbeat" — keep-alive every 30s through proxies
export const SseChangeEvent = z.object({
  type: z.literal('change'),
  workspaceId: uuid,
  newRevision: z.string(),
});

export const SseHeartbeatEvent = z.object({
  type: z.literal('heartbeat'),
  ts: z.string().datetime(),
});

// F8-04: the plan state of an account that bills this workspace changed
// (webhook, seats, membership). No payload: the client refreshes its
// workspace list once. Older desktops ignore unknown types.
export const SseAccountEvent = z.object({
  type: z.literal('account'),
});

export const SseEvent = z.discriminatedUnion('type', [
  SseChangeEvent,
  SseHeartbeatEvent,
  SseAccountEvent,
  SseHelloEvent,
  SsePresenceSnapshotEvent,
  SsePresenceEvent,
  SseCommentsEvent,
  SseNotifyEvent,
]);
export type SseEvent = z.infer<typeof SseEvent>;

// ─────────────────────────────────────────────────────────
// Conflict log
// ─────────────────────────────────────────────────────────

export const ConflictLogEntry = z.object({
  id: uuid,
  workspaceId: uuid,
  table: SyncTable,
  rowId: uuid,
  previousState: z.record(z.unknown()),
  overwrittenBy: z.object({
    userId: uuid,
    name: z.string(),
  }),
  overwrittenAt: z.string().datetime(),
});
export type ConflictLogEntry = z.infer<typeof ConflictLogEntry>;

export const ListConflictsInput = z.object({
  workspaceId: uuid,
});
export const ListConflictsOutput = z.object({
  conflicts: z.array(ConflictLogEntry),
});

export const RestoreConflictInput = z.object({
  conflictId: uuid,
});
