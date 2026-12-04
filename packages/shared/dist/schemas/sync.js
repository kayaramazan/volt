"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RestoreConflictInput = exports.ListConflictsOutput = exports.ListConflictsInput = exports.ConflictLogEntry = exports.SseEvent = exports.SseAccountEvent = exports.SseHeartbeatEvent = exports.SseChangeEvent = exports.SyncPullOutput = exports.FetchedChange = exports.RestoreRowInput = exports.ChangeEntryDetail = exports.ChangeEntryInput = exports.ChangeHistoryPage = exports.ChangeHistoryInput = exports.ChangeLogEntry = exports.HistoryActor = exports.DELETED_USER_NAME = exports.HISTORY_FIELD_PREVIEW_BYTES = exports.HISTORY_PAGE_SIZE = exports.ChangeOp = exports.HistoryTable = exports.SyncPullInput = exports.SyncPushConflict = exports.SyncPushOutput = exports.SyncRefusedRow = exports.FOLDER_READ_ONLY_LIMIT = exports.SyncRowLimitKey = exports.SyncPushInput = exports.PUSH_MAX_CHANGES = exports.PUSH_SINGLE_CHANGE_MAX_BYTES = exports.SYNC_PUSH_BODY_LIMIT_BYTES = exports.PUSH_CHUNK_MAX_BYTES = exports.PUSH_CHUNK_MAX_CHANGES = exports.SyncChange = exports.WorkspaceGlobalsData = exports.GLOBALS_MAX_BYTES = exports.GLOBALS_MAX_VARIABLES = exports.MOCKS_MIN_SERVER = exports.FOLDER_ACL_MIN_SERVER = exports.SYNC_VERSION = exports.LEGACY_SYNC_TABLES = exports.SyncTable = void 0;
const zod_1 = require("zod");
const workspace_1 = require("./workspace");
const collab_1 = require("./collab");
const uuid = zod_1.z.string().uuid();
// Each syncable table is identified by a small enum. Keeps the sync engine
// table-agnostic and the wire format compact.
// F3-00: `globals` and `chain_board` sync through the descriptor registry on
// both sides (docs/decisions/F3.md); the first four keep hand-written code.
exports.SyncTable = zod_1.z.enum(['collection', 'request', 'environment', 'history', 'globals', 'chain_board']);
/** What a pull without `tables` returns (exactly what pre-F3 desktops get). */
exports.LEGACY_SYNC_TABLES = ['collection', 'request', 'environment'];
/**
 * Sync protocol version this backend speaks (pull `syncVersion`). A backend
 * that omits it counts as 1; the desktop sends registry tables only at >= 3.
 */
exports.SYNC_VERSION = 4;
/** F6-02: the desktop honours a collection's `editors` only from a backend at this version or newer. */
exports.FOLDER_ACL_MIN_SERVER = 4;
/** F3-03: the desktop sends a collection's `mocks` only to a backend at this version or newer. */
exports.MOCKS_MIN_SERVER = 3;
// ─────────────────────────────────────────────────────────
// F3-01: per-workspace globals (one row per workspace, rowId = workspaceId)
// ─────────────────────────────────────────────────────────
exports.GLOBALS_MAX_VARIABLES = 500;
exports.GLOBALS_MAX_BYTES = 256 * 1024;
const jsonBytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
/**
 * Wire payload of a `globals` upsert. `variables` may be absent (keep the
 * stored list); secret values are blanked by the server scrub.
 */
exports.WorkspaceGlobalsData = zod_1.z
    .object({
    id: uuid.optional(),
    variables: zod_1.z.array(workspace_1.Variable).max(exports.GLOBALS_MAX_VARIABLES).optional(),
})
    .refine((d) => d.variables === undefined || jsonBytes(d.variables) <= exports.GLOBALS_MAX_BYTES, {
    message: `Globals are larger than ${exports.GLOBALS_MAX_BYTES / 1024} KB.`,
    path: ['variables'],
});
// A change is either an upsert (with full row payload) or a delete (just the id).
// The shape of `data` depends on the table; we validate it on the server
// after dispatching by table.
exports.SyncChange = zod_1.z.discriminatedUnion('op', [
    zod_1.z.object({
        op: zod_1.z.literal('upsert'),
        table: exports.SyncTable,
        rowId: uuid,
        data: zod_1.z.record(zod_1.z.unknown()), // server-side per-table validators handle the shape
    }),
    zod_1.z.object({
        op: zod_1.z.literal('delete'),
        table: exports.SyncTable,
        rowId: uuid,
    }),
]);
// ─────────────────────────────────────────────────────────
// Push
// ─────────────────────────────────────────────────────────
// Push size limits (docs/decisions/F0.5.md, P-01). The client splits a large
// dirty set into chunks of at most PUSH_CHUNK_MAX_CHANGES changes and
// PUSH_CHUNK_MAX_BYTES of serialized changes; the server accepts JSON bodies
// up to SYNC_PUSH_BODY_LIMIT_BYTES. A single change larger than
// PUSH_SINGLE_CHANGE_MAX_BYTES can never fit and is not sent.
exports.PUSH_CHUNK_MAX_CHANGES = 200;
exports.PUSH_CHUNK_MAX_BYTES = 1024 * 1024;
exports.SYNC_PUSH_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
exports.PUSH_SINGLE_CHANGE_MAX_BYTES = Math.floor(1.9 * 1024 * 1024);
// Hard cap per push request. Stays 500 so older clients keep working.
exports.PUSH_MAX_CHANGES = 500;
exports.SyncPushInput = zod_1.z.object({
    workspaceId: uuid,
    // The revision the client last saw. If this is stale, server returns 409.
    baseRevision: zod_1.z.string(), // bigint as string to survive JSON
    // Batched changes — usually 1-20, capped at PUSH_MAX_CHANGES.
    changes: zod_1.z.array(exports.SyncChange).min(1).max(exports.PUSH_MAX_CHANGES),
    // F8-03: the client handles per-row plan refusals. The server then applies
    // the rest of the batch and lists refused rows in `refused` instead of
    // failing the push. Omitted by older desktops.
    refusals: zod_1.z.boolean().optional(),
});
/** Plan limit keys a sync push can hit (subset of PlanLimitKey). */
exports.SyncRowLimitKey = zod_1.z.enum(['requestsPerWorkspace', 'chainBoardsPerWorkspace', 'mocksPerCollection']);
/** F6-02: a write refused because the folder is read-only for the caller. */
exports.FOLDER_READ_ONLY_LIMIT = 'folderReadOnly';
exports.SyncRefusedRow = zod_1.z.object({
    table: exports.SyncTable,
    rowId: uuid,
    limit: zod_1.z.union([exports.SyncRowLimitKey, zod_1.z.literal(exports.FOLDER_READ_ONLY_LIMIT)]),
    max: zod_1.z.number(),
    plan: zod_1.z.string(),
    /** `folderReadOnly` only: the server's current row (wire shape of a pull
     *  change, `editors` included) so the desktop can apply it after recording
     *  the conflict. Absent when `deleted` is true. */
    current: zod_1.z.record(zod_1.z.unknown()).optional(),
    /** `folderReadOnly` only: the row is gone on the server. */
    deleted: zod_1.z.boolean().optional(),
});
// Each applied change gets a new revision number assigned by the server.
exports.SyncPushOutput = zod_1.z.object({
    newRevision: zod_1.z.string(), // the workspace's new currentRevision
    applied: zod_1.z.array(zod_1.z.object({
        table: exports.SyncTable,
        rowId: uuid,
        revision: zod_1.z.string(),
    })),
    // F8-03: rows refused by a plan limit (only when the push sent
    // `refusals: true`). Refused rows are not in `applied`. A refused
    // `collection` row was applied without its `mocks` growth.
    refused: zod_1.z.array(exports.SyncRefusedRow).optional(),
});
// 409 conflict response — client must pull then retry.
exports.SyncPushConflict = zod_1.z.object({
    error: zod_1.z.literal('REVISION_CONFLICT'),
    workspaceId: uuid,
    baseRevision: zod_1.z.string(),
    currentRevision: zod_1.z.string(),
});
// ─────────────────────────────────────────────────────────
// Pull
// ─────────────────────────────────────────────────────────
exports.SyncPullInput = zod_1.z.object({
    workspaceId: uuid,
    // Return changes with revision > since.
    since: zod_1.z.string(),
    // F3-00: comma-separated SyncTable list. Omitted = the legacy three only.
    tables: zod_1.z
        .string()
        .max(200)
        .optional()
        .transform((s) => (s === undefined ? undefined : s.split(',').map((t) => t.trim()).filter(Boolean)))
        .pipe(zod_1.z.array(exports.SyncTable).max(10).optional()),
});
// ─────────────────────────────────────────────────────────
// F4: change history (docs/decisions/F4.md)
// ─────────────────────────────────────────────────────────
/** Tables with server change history: every SyncTable except `history`. */
exports.HistoryTable = zod_1.z.enum(['collection', 'request', 'environment', 'globals', 'chain_board']);
exports.ChangeOp = zod_1.z.enum(['create', 'update', 'delete', 'restore']);
/** Entries per history page (newest first). */
exports.HISTORY_PAGE_SIZE = 50;
/** Field values in the entry detail are cut to this many bytes of JSON unless `full` is asked. */
exports.HISTORY_FIELD_PREVIEW_BYTES = 20 * 1024;
/** Name shown for an author whose account was deleted. */
exports.DELETED_USER_NAME = 'Deleted user';
/** Who made a change. `deleted`: the account no longer exists. */
exports.HistoryActor = zod_1.z.object({
    id: uuid,
    name: zod_1.z.string(),
    deleted: zod_1.z.literal(true).optional(),
});
const revisionStr = zod_1.z.string().regex(/^\d{1,19}$/);
exports.ChangeLogEntry = zod_1.z.object({
    /** Revision this change produced; also the page cursor. */
    revision: zod_1.z.string(),
    op: exports.ChangeOp,
    /** Changed field names (server column names, camelCase). */
    fields: zod_1.z.array(zod_1.z.string()),
    /** Fields whose previous value is not stored (over the size cap or purged). */
    omitted: zod_1.z.array(zod_1.z.string()),
    actor: exports.HistoryActor.nullable(),
    at: zod_1.z.string(),
});
exports.ChangeHistoryInput = zod_1.z.object({
    workspaceId: uuid,
    table: exports.HistoryTable,
    rowId: uuid,
    /** `nextCursor` of the previous page; entries with a lower revision follow. */
    cursor: revisionStr.optional(),
});
exports.ChangeHistoryPage = zod_1.z.object({
    /** From the row's `updated_by` / `updated_at`; null before F4 or for unknown rows. */
    lastEditedBy: exports.HistoryActor.nullable(),
    lastEditedAt: zod_1.z.string().nullable(),
    /** The plan's `changeHistoryDays` (grace keeps the paid value). */
    retentionDays: zod_1.z.number().int(),
    plan: zod_1.z.string(),
    accountKind: zod_1.z.enum(['user', 'org', 'team']),
    entries: zod_1.z.array(exports.ChangeLogEntry),
    nextCursor: zod_1.z.string().nullable(),
});
exports.ChangeEntryInput = zod_1.z.object({
    workspaceId: uuid,
    table: exports.HistoryTable,
    rowId: uuid,
    revision: revisionStr,
    /** 'Show all': no per-field preview cap. */
    full: zod_1.z
        .union([zod_1.z.boolean(), zod_1.z.enum(['1', 'true', '0', 'false'])])
        .optional()
        .transform((v) => v === true || v === '1' || v === 'true'),
});
exports.ChangeEntryDetail = zod_1.z.object({
    entry: exports.ChangeLogEntry,
    /** Values before this change; null on create. */
    before: zod_1.z.record(zod_1.z.unknown()).nullable(),
    /** Values right after this change; null on delete. */
    after: zod_1.z.record(zod_1.z.unknown()).nullable(),
    /** Paths like 'before.body' whose value is the first 20 KB of its JSON text (a string). */
    truncated: zod_1.z.array(zod_1.z.string()),
    /** Fields whose value is not stored (size cap or flip-to-secret purge). */
    unavailable: zod_1.z.array(zod_1.z.string()),
});
exports.RestoreRowInput = zod_1.z.object({
    workspaceId: uuid,
    table: exports.HistoryTable,
    rowId: uuid,
    /** Restore the row's content as of this revision. */
    asOf: revisionStr,
    /** The row revision the client last saw: 409 HISTORY_STALE when it moved. */
    expectedRevision: revisionStr.optional(),
});
/** F4: last writer of a pulled row (absent from older backends). */
const rowEditMeta = {
    updatedBy: exports.HistoryActor.nullable().optional(),
    updatedAt: zod_1.z.string().optional(),
};
// A "fetched" change includes the new revision and full row state.
exports.FetchedChange = zod_1.z.discriminatedUnion('op', [
    zod_1.z.object({
        op: zod_1.z.literal('upsert'),
        table: exports.SyncTable,
        rowId: uuid,
        revision: zod_1.z.string(),
        data: zod_1.z.record(zod_1.z.unknown()),
        ...rowEditMeta,
    }),
    zod_1.z.object({
        op: zod_1.z.literal('delete'),
        table: exports.SyncTable,
        rowId: uuid,
        revision: zod_1.z.string(),
        ...rowEditMeta,
    }),
]);
exports.SyncPullOutput = zod_1.z.object({
    currentRevision: zod_1.z.string(),
    changes: zod_1.z.array(exports.FetchedChange),
    // F3-00: protocol version (SYNC_VERSION). Absent from older backends = 1.
    syncVersion: zod_1.z.number().int().optional(),
});
// ─────────────────────────────────────────────────────────
// SSE event payloads
// ─────────────────────────────────────────────────────────
// Events sent over SSE for real-time push:
// - "change" — a workspace had a new push, client should pull
// - "heartbeat" — keep-alive every 30s through proxies
exports.SseChangeEvent = zod_1.z.object({
    type: zod_1.z.literal('change'),
    workspaceId: uuid,
    newRevision: zod_1.z.string(),
});
exports.SseHeartbeatEvent = zod_1.z.object({
    type: zod_1.z.literal('heartbeat'),
    ts: zod_1.z.string().datetime(),
});
// F8-04: the plan state of an account that bills this workspace changed
// (webhook, seats, membership). No payload: the client refreshes its
// workspace list once. Older desktops ignore unknown types.
exports.SseAccountEvent = zod_1.z.object({
    type: zod_1.z.literal('account'),
});
exports.SseEvent = zod_1.z.discriminatedUnion('type', [
    exports.SseChangeEvent,
    exports.SseHeartbeatEvent,
    exports.SseAccountEvent,
    collab_1.SseHelloEvent,
    collab_1.SsePresenceSnapshotEvent,
    collab_1.SsePresenceEvent,
    collab_1.SseCommentsEvent,
    collab_1.SseNotifyEvent,
]);
// ─────────────────────────────────────────────────────────
// Conflict log
// ─────────────────────────────────────────────────────────
exports.ConflictLogEntry = zod_1.z.object({
    id: uuid,
    workspaceId: uuid,
    table: exports.SyncTable,
    rowId: uuid,
    previousState: zod_1.z.record(zod_1.z.unknown()),
    overwrittenBy: zod_1.z.object({
        userId: uuid,
        name: zod_1.z.string(),
    }),
    overwrittenAt: zod_1.z.string().datetime(),
});
exports.ListConflictsInput = zod_1.z.object({
    workspaceId: uuid,
});
exports.ListConflictsOutput = zod_1.z.object({
    conflicts: zod_1.z.array(exports.ConflictLogEntry),
});
exports.RestoreConflictInput = zod_1.z.object({
    conflictId: uuid,
});
//# sourceMappingURL=sync.js.map