import { z } from 'zod';
export declare const SyncTable: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
export type SyncTable = z.infer<typeof SyncTable>;
/** What a pull without `tables` returns (exactly what pre-F3 desktops get). */
export declare const LEGACY_SYNC_TABLES: readonly ["collection", "request", "environment"];
/**
 * Sync protocol version this backend speaks (pull `syncVersion`). A backend
 * that omits it counts as 1; the desktop sends registry tables only at >= 3.
 */
export declare const SYNC_VERSION = 4;
/** F6-02: the desktop honours a collection's `editors` only from a backend at this version or newer. */
export declare const FOLDER_ACL_MIN_SERVER = 4;
/** F3-03: the desktop sends a collection's `mocks` only to a backend at this version or newer. */
export declare const MOCKS_MIN_SERVER = 3;
export declare const GLOBALS_MAX_VARIABLES = 500;
export declare const GLOBALS_MAX_BYTES: number;
/**
 * Wire payload of a `globals` upsert. `variables` may be absent (keep the
 * stored list); secret values are blanked by the server scrub.
 */
export declare const WorkspaceGlobalsData: z.ZodEffects<z.ZodObject<{
    id: z.ZodOptional<z.ZodString>;
    variables: z.ZodOptional<z.ZodArray<z.ZodObject<{
        key: z.ZodString;
        value: z.ZodString;
        secretRef: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        localValue: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        enabled: z.ZodOptional<z.ZodBoolean>;
        secret: z.ZodOptional<z.ZodBoolean>;
    }, "strip", z.ZodTypeAny, {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }, {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }>, "many">>;
}, "strip", z.ZodTypeAny, {
    id?: string | undefined;
    variables?: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
}, {
    id?: string | undefined;
    variables?: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
}>, {
    id?: string | undefined;
    variables?: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
}, {
    id?: string | undefined;
    variables?: {
        value: string;
        key: string;
        enabled?: boolean | undefined;
        secretRef?: string | null | undefined;
        localValue?: string | null | undefined;
        secret?: boolean | undefined;
    }[] | undefined;
}>;
export type WorkspaceGlobalsData = z.infer<typeof WorkspaceGlobalsData>;
export declare const SyncChange: z.ZodDiscriminatedUnion<"op", [z.ZodObject<{
    op: z.ZodLiteral<"upsert">;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    data: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    data: Record<string, unknown>;
    rowId: string;
    op: "upsert";
}, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    data: Record<string, unknown>;
    rowId: string;
    op: "upsert";
}>, z.ZodObject<{
    op: z.ZodLiteral<"delete">;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    op: "delete";
}, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    op: "delete";
}>]>;
export type SyncChange = z.infer<typeof SyncChange>;
export declare const PUSH_CHUNK_MAX_CHANGES = 200;
export declare const PUSH_CHUNK_MAX_BYTES: number;
export declare const SYNC_PUSH_BODY_LIMIT_BYTES: number;
export declare const PUSH_SINGLE_CHANGE_MAX_BYTES: number;
export declare const PUSH_MAX_CHANGES = 500;
export declare const SyncPushInput: z.ZodObject<{
    workspaceId: z.ZodString;
    baseRevision: z.ZodString;
    changes: z.ZodArray<z.ZodDiscriminatedUnion<"op", [z.ZodObject<{
        op: z.ZodLiteral<"upsert">;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        data: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
    }, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
    }>, z.ZodObject<{
        op: z.ZodLiteral<"delete">;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        op: "delete";
    }, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        op: "delete";
    }>]>, "many">;
    refusals: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
    baseRevision: string;
    changes: ({
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
    } | {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        op: "delete";
    })[];
    refusals?: boolean | undefined;
}, {
    workspaceId: string;
    baseRevision: string;
    changes: ({
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
    } | {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        op: "delete";
    })[];
    refusals?: boolean | undefined;
}>;
export type SyncPushInput = z.infer<typeof SyncPushInput>;
/** Plan limit keys a sync push can hit (subset of PlanLimitKey). */
export declare const SyncRowLimitKey: z.ZodEnum<["requestsPerWorkspace", "chainBoardsPerWorkspace", "mocksPerCollection"]>;
export type SyncRowLimitKey = z.infer<typeof SyncRowLimitKey>;
/** F6-02: a write refused because the folder is read-only for the caller. */
export declare const FOLDER_READ_ONLY_LIMIT: "folderReadOnly";
export declare const SyncRefusedRow: z.ZodObject<{
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    limit: z.ZodUnion<[z.ZodEnum<["requestsPerWorkspace", "chainBoardsPerWorkspace", "mocksPerCollection"]>, z.ZodLiteral<"folderReadOnly">]>;
    max: z.ZodNumber;
    plan: z.ZodString;
    /** `folderReadOnly` only: the server's current row (wire shape of a pull
     *  change, `editors` included) so the desktop can apply it after recording
     *  the conflict. Absent when `deleted` is true. */
    current: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    /** `folderReadOnly` only: the row is gone on the server. */
    deleted: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    plan: string;
    rowId: string;
    limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection" | "folderReadOnly";
    max: number;
    current?: Record<string, unknown> | undefined;
    deleted?: boolean | undefined;
}, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    plan: string;
    rowId: string;
    limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection" | "folderReadOnly";
    max: number;
    current?: Record<string, unknown> | undefined;
    deleted?: boolean | undefined;
}>;
export type SyncRefusedRow = z.infer<typeof SyncRefusedRow>;
export declare const SyncPushOutput: z.ZodObject<{
    newRevision: z.ZodString;
    applied: z.ZodArray<z.ZodObject<{
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        revision: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
    }, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
    }>, "many">;
    refused: z.ZodOptional<z.ZodArray<z.ZodObject<{
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        limit: z.ZodUnion<[z.ZodEnum<["requestsPerWorkspace", "chainBoardsPerWorkspace", "mocksPerCollection"]>, z.ZodLiteral<"folderReadOnly">]>;
        max: z.ZodNumber;
        plan: z.ZodString;
        /** `folderReadOnly` only: the server's current row (wire shape of a pull
         *  change, `editors` included) so the desktop can apply it after recording
         *  the conflict. Absent when `deleted` is true. */
        current: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
        /** `folderReadOnly` only: the row is gone on the server. */
        deleted: z.ZodOptional<z.ZodBoolean>;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        plan: string;
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection" | "folderReadOnly";
        max: number;
        current?: Record<string, unknown> | undefined;
        deleted?: boolean | undefined;
    }, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        plan: string;
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection" | "folderReadOnly";
        max: number;
        current?: Record<string, unknown> | undefined;
        deleted?: boolean | undefined;
    }>, "many">>;
}, "strip", z.ZodTypeAny, {
    newRevision: string;
    applied: {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
    }[];
    refused?: {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        plan: string;
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection" | "folderReadOnly";
        max: number;
        current?: Record<string, unknown> | undefined;
        deleted?: boolean | undefined;
    }[] | undefined;
}, {
    newRevision: string;
    applied: {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
    }[];
    refused?: {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        plan: string;
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection" | "folderReadOnly";
        max: number;
        current?: Record<string, unknown> | undefined;
        deleted?: boolean | undefined;
    }[] | undefined;
}>;
export type SyncPushOutput = z.infer<typeof SyncPushOutput>;
export declare const SyncPushConflict: z.ZodObject<{
    error: z.ZodLiteral<"REVISION_CONFLICT">;
    workspaceId: z.ZodString;
    baseRevision: z.ZodString;
    currentRevision: z.ZodString;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
    error: "REVISION_CONFLICT";
    currentRevision: string;
    baseRevision: string;
}, {
    workspaceId: string;
    error: "REVISION_CONFLICT";
    currentRevision: string;
    baseRevision: string;
}>;
export type SyncPushConflict = z.infer<typeof SyncPushConflict>;
export declare const SyncPullInput: z.ZodObject<{
    workspaceId: z.ZodString;
    since: z.ZodString;
    tables: z.ZodPipeline<z.ZodEffects<z.ZodOptional<z.ZodString>, string[] | undefined, string | undefined>, z.ZodOptional<z.ZodArray<z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>, "many">>>;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
    since: string;
    tables?: ("request" | "collection" | "environment" | "history" | "globals" | "chain_board")[] | undefined;
}, {
    workspaceId: string;
    since: string;
    tables?: string | undefined;
}>;
export type SyncPullInput = z.infer<typeof SyncPullInput>;
/** Tables with server change history: every SyncTable except `history`. */
export declare const HistoryTable: z.ZodEnum<["collection", "request", "environment", "globals", "chain_board"]>;
export type HistoryTable = z.infer<typeof HistoryTable>;
export declare const ChangeOp: z.ZodEnum<["create", "update", "delete", "restore"]>;
export type ChangeOp = z.infer<typeof ChangeOp>;
/** Entries per history page (newest first). */
export declare const HISTORY_PAGE_SIZE = 50;
/** Field values in the entry detail are cut to this many bytes of JSON unless `full` is asked. */
export declare const HISTORY_FIELD_PREVIEW_BYTES: number;
/** Name shown for an author whose account was deleted. */
export declare const DELETED_USER_NAME = "Deleted user";
/** Who made a change. `deleted`: the account no longer exists. */
export declare const HistoryActor: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    deleted: z.ZodOptional<z.ZodLiteral<true>>;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
    deleted?: true | undefined;
}, {
    name: string;
    id: string;
    deleted?: true | undefined;
}>;
export type HistoryActor = z.infer<typeof HistoryActor>;
export declare const ChangeLogEntry: z.ZodObject<{
    /** Revision this change produced; also the page cursor. */
    revision: z.ZodString;
    op: z.ZodEnum<["create", "update", "delete", "restore"]>;
    /** Changed field names (server column names, camelCase). */
    fields: z.ZodArray<z.ZodString, "many">;
    /** Fields whose previous value is not stored (over the size cap or purged). */
    omitted: z.ZodArray<z.ZodString, "many">;
    actor: z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        deleted: z.ZodOptional<z.ZodLiteral<true>>;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }>>;
    at: z.ZodString;
}, "strip", z.ZodTypeAny, {
    at: string;
    fields: string[];
    revision: string;
    actor: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null;
    op: "delete" | "create" | "update" | "restore";
    omitted: string[];
}, {
    at: string;
    fields: string[];
    revision: string;
    actor: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null;
    op: "delete" | "create" | "update" | "restore";
    omitted: string[];
}>;
export type ChangeLogEntry = z.infer<typeof ChangeLogEntry>;
export declare const ChangeHistoryInput: z.ZodObject<{
    workspaceId: z.ZodString;
    table: z.ZodEnum<["collection", "request", "environment", "globals", "chain_board"]>;
    rowId: z.ZodString;
    /** `nextCursor` of the previous page; entries with a lower revision follow. */
    cursor: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "globals" | "chain_board";
    workspaceId: string;
    rowId: string;
    cursor?: string | undefined;
}, {
    table: "request" | "collection" | "environment" | "globals" | "chain_board";
    workspaceId: string;
    rowId: string;
    cursor?: string | undefined;
}>;
export type ChangeHistoryInput = z.infer<typeof ChangeHistoryInput>;
export declare const ChangeHistoryPage: z.ZodObject<{
    /** From the row's `updated_by` / `updated_at`; null before F4 or for unknown rows. */
    lastEditedBy: z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        deleted: z.ZodOptional<z.ZodLiteral<true>>;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }>>;
    lastEditedAt: z.ZodNullable<z.ZodString>;
    /** The plan's `changeHistoryDays` (grace keeps the paid value). */
    retentionDays: z.ZodNumber;
    plan: z.ZodString;
    accountKind: z.ZodEnum<["user", "org", "team"]>;
    entries: z.ZodArray<z.ZodObject<{
        /** Revision this change produced; also the page cursor. */
        revision: z.ZodString;
        op: z.ZodEnum<["create", "update", "delete", "restore"]>;
        /** Changed field names (server column names, camelCase). */
        fields: z.ZodArray<z.ZodString, "many">;
        /** Fields whose previous value is not stored (over the size cap or purged). */
        omitted: z.ZodArray<z.ZodString, "many">;
        actor: z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            deleted: z.ZodOptional<z.ZodLiteral<true>>;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }>>;
        at: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    }, {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    }>, "many">;
    nextCursor: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    plan: string;
    entries: {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    }[];
    lastEditedBy: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null;
    lastEditedAt: string | null;
    retentionDays: number;
    accountKind: "team" | "user" | "org";
    nextCursor: string | null;
}, {
    plan: string;
    entries: {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    }[];
    lastEditedBy: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null;
    lastEditedAt: string | null;
    retentionDays: number;
    accountKind: "team" | "user" | "org";
    nextCursor: string | null;
}>;
export type ChangeHistoryPage = z.infer<typeof ChangeHistoryPage>;
export declare const ChangeEntryInput: z.ZodObject<{
    workspaceId: z.ZodString;
    table: z.ZodEnum<["collection", "request", "environment", "globals", "chain_board"]>;
    rowId: z.ZodString;
    revision: z.ZodString;
    /** 'Show all': no per-field preview cap. */
    full: z.ZodEffects<z.ZodOptional<z.ZodUnion<[z.ZodBoolean, z.ZodEnum<["1", "true", "0", "false"]>]>>, boolean, boolean | "0" | "1" | "true" | "false" | undefined>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "globals" | "chain_board";
    workspaceId: string;
    revision: string;
    rowId: string;
    full: boolean;
}, {
    table: "request" | "collection" | "environment" | "globals" | "chain_board";
    workspaceId: string;
    revision: string;
    rowId: string;
    full?: boolean | "0" | "1" | "true" | "false" | undefined;
}>;
export type ChangeEntryInput = z.input<typeof ChangeEntryInput>;
export declare const ChangeEntryDetail: z.ZodObject<{
    entry: z.ZodObject<{
        /** Revision this change produced; also the page cursor. */
        revision: z.ZodString;
        op: z.ZodEnum<["create", "update", "delete", "restore"]>;
        /** Changed field names (server column names, camelCase). */
        fields: z.ZodArray<z.ZodString, "many">;
        /** Fields whose previous value is not stored (over the size cap or purged). */
        omitted: z.ZodArray<z.ZodString, "many">;
        actor: z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            deleted: z.ZodOptional<z.ZodLiteral<true>>;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }>>;
        at: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    }, {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    }>;
    /** Values before this change; null on create. */
    before: z.ZodNullable<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    /** Values right after this change; null on delete. */
    after: z.ZodNullable<z.ZodRecord<z.ZodString, z.ZodUnknown>>;
    /** Paths like 'before.body' whose value is the first 20 KB of its JSON text (a string). */
    truncated: z.ZodArray<z.ZodString, "many">;
    /** Fields whose value is not stored (size cap or flip-to-secret purge). */
    unavailable: z.ZodArray<z.ZodString, "many">;
}, "strip", z.ZodTypeAny, {
    before: Record<string, unknown> | null;
    entry: {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    };
    after: Record<string, unknown> | null;
    truncated: string[];
    unavailable: string[];
}, {
    before: Record<string, unknown> | null;
    entry: {
        at: string;
        fields: string[];
        revision: string;
        actor: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null;
        op: "delete" | "create" | "update" | "restore";
        omitted: string[];
    };
    after: Record<string, unknown> | null;
    truncated: string[];
    unavailable: string[];
}>;
export type ChangeEntryDetail = z.infer<typeof ChangeEntryDetail>;
export declare const RestoreRowInput: z.ZodObject<{
    workspaceId: z.ZodString;
    table: z.ZodEnum<["collection", "request", "environment", "globals", "chain_board"]>;
    rowId: z.ZodString;
    /** Restore the row's content as of this revision. */
    asOf: z.ZodString;
    /** The row revision the client last saw: 409 HISTORY_STALE when it moved. */
    expectedRevision: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "globals" | "chain_board";
    workspaceId: string;
    rowId: string;
    asOf: string;
    expectedRevision?: string | undefined;
}, {
    table: "request" | "collection" | "environment" | "globals" | "chain_board";
    workspaceId: string;
    rowId: string;
    asOf: string;
    expectedRevision?: string | undefined;
}>;
export type RestoreRowInput = z.infer<typeof RestoreRowInput>;
export declare const FetchedChange: z.ZodDiscriminatedUnion<"op", [z.ZodObject<{
    updatedBy: z.ZodOptional<z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        deleted: z.ZodOptional<z.ZodLiteral<true>>;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }>>>;
    updatedAt: z.ZodOptional<z.ZodString>;
    op: z.ZodLiteral<"upsert">;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    revision: z.ZodString;
    data: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    revision: string;
    data: Record<string, unknown>;
    rowId: string;
    op: "upsert";
    updatedAt?: string | undefined;
    updatedBy?: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null | undefined;
}, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    revision: string;
    data: Record<string, unknown>;
    rowId: string;
    op: "upsert";
    updatedAt?: string | undefined;
    updatedBy?: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null | undefined;
}>, z.ZodObject<{
    updatedBy: z.ZodOptional<z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
        deleted: z.ZodOptional<z.ZodLiteral<true>>;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }, {
        name: string;
        id: string;
        deleted?: true | undefined;
    }>>>;
    updatedAt: z.ZodOptional<z.ZodString>;
    op: z.ZodLiteral<"delete">;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    revision: z.ZodString;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    revision: string;
    rowId: string;
    op: "delete";
    updatedAt?: string | undefined;
    updatedBy?: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null | undefined;
}, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    revision: string;
    rowId: string;
    op: "delete";
    updatedAt?: string | undefined;
    updatedBy?: {
        name: string;
        id: string;
        deleted?: true | undefined;
    } | null | undefined;
}>]>;
export type FetchedChange = z.infer<typeof FetchedChange>;
export declare const SyncPullOutput: z.ZodObject<{
    currentRevision: z.ZodString;
    changes: z.ZodArray<z.ZodDiscriminatedUnion<"op", [z.ZodObject<{
        updatedBy: z.ZodOptional<z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            deleted: z.ZodOptional<z.ZodLiteral<true>>;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }>>>;
        updatedAt: z.ZodOptional<z.ZodString>;
        op: z.ZodLiteral<"upsert">;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        revision: z.ZodString;
        data: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    }, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    }>, z.ZodObject<{
        updatedBy: z.ZodOptional<z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            deleted: z.ZodOptional<z.ZodLiteral<true>>;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }, {
            name: string;
            id: string;
            deleted?: true | undefined;
        }>>>;
        updatedAt: z.ZodOptional<z.ZodString>;
        op: z.ZodLiteral<"delete">;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        revision: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
        op: "delete";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    }, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
        op: "delete";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    }>]>, "many">;
    syncVersion: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    currentRevision: string;
    changes: ({
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    } | {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
        op: "delete";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    })[];
    syncVersion?: number | undefined;
}, {
    currentRevision: string;
    changes: ({
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        data: Record<string, unknown>;
        rowId: string;
        op: "upsert";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    } | {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        revision: string;
        rowId: string;
        op: "delete";
        updatedAt?: string | undefined;
        updatedBy?: {
            name: string;
            id: string;
            deleted?: true | undefined;
        } | null | undefined;
    })[];
    syncVersion?: number | undefined;
}>;
export type SyncPullOutput = z.infer<typeof SyncPullOutput>;
export declare const SseChangeEvent: z.ZodObject<{
    type: z.ZodLiteral<"change">;
    workspaceId: z.ZodString;
    newRevision: z.ZodString;
}, "strip", z.ZodTypeAny, {
    type: "change";
    workspaceId: string;
    newRevision: string;
}, {
    type: "change";
    workspaceId: string;
    newRevision: string;
}>;
export declare const SseHeartbeatEvent: z.ZodObject<{
    type: z.ZodLiteral<"heartbeat">;
    ts: z.ZodString;
}, "strip", z.ZodTypeAny, {
    type: "heartbeat";
    ts: string;
}, {
    type: "heartbeat";
    ts: string;
}>;
export declare const SseAccountEvent: z.ZodObject<{
    type: z.ZodLiteral<"account">;
}, "strip", z.ZodTypeAny, {
    type: "account";
}, {
    type: "account";
}>;
export declare const SseEvent: z.ZodDiscriminatedUnion<"type", [z.ZodObject<{
    type: z.ZodLiteral<"change">;
    workspaceId: z.ZodString;
    newRevision: z.ZodString;
}, "strip", z.ZodTypeAny, {
    type: "change";
    workspaceId: string;
    newRevision: string;
}, {
    type: "change";
    workspaceId: string;
    newRevision: string;
}>, z.ZodObject<{
    type: z.ZodLiteral<"heartbeat">;
    ts: z.ZodString;
}, "strip", z.ZodTypeAny, {
    type: "heartbeat";
    ts: string;
}, {
    type: "heartbeat";
    ts: string;
}>, z.ZodObject<{
    type: z.ZodLiteral<"account">;
}, "strip", z.ZodTypeAny, {
    type: "account";
}, {
    type: "account";
}>, z.ZodObject<{
    type: z.ZodLiteral<"hello">;
    connectionId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    type: "hello";
    connectionId: string;
}, {
    type: "hello";
    connectionId: string;
}>, z.ZodObject<{
    type: z.ZodLiteral<"presence:snapshot">;
    entries: z.ZodArray<z.ZodObject<{
        connectionId: z.ZodString;
        userId: z.ZodString;
        rowId: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }, {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    type: "presence:snapshot";
    entries: {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }[];
}, {
    type: "presence:snapshot";
    entries: {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }[];
}>, z.ZodObject<{
    type: z.ZodLiteral<"presence">;
    workspaceId: z.ZodString;
    connectionId: z.ZodString;
    userId: z.ZodString;
    rowId: z.ZodNullable<z.ZodString>;
    gone: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    type: "presence";
    workspaceId: string;
    userId: string;
    rowId: string | null;
    connectionId: string;
    gone?: boolean | undefined;
}, {
    type: "presence";
    workspaceId: string;
    userId: string;
    rowId: string | null;
    connectionId: string;
    gone?: boolean | undefined;
}>, z.ZodObject<{
    type: z.ZodLiteral<"comments">;
    workspaceId: z.ZodString;
    table: z.ZodEnum<["request", "collection"]>;
    rowId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection";
    type: "comments";
    workspaceId: string;
    rowId: string;
}, {
    table: "request" | "collection";
    type: "comments";
    workspaceId: string;
    rowId: string;
}>, z.ZodObject<{
    type: z.ZodLiteral<"notify">;
}, "strip", z.ZodTypeAny, {
    type: "notify";
}, {
    type: "notify";
}>]>;
export type SseEvent = z.infer<typeof SseEvent>;
export declare const ConflictLogEntry: z.ZodObject<{
    id: z.ZodString;
    workspaceId: z.ZodString;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    previousState: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    overwrittenBy: z.ZodObject<{
        userId: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        name: string;
        userId: string;
    }, {
        name: string;
        userId: string;
    }>;
    overwrittenAt: z.ZodString;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    id: string;
    workspaceId: string;
    rowId: string;
    previousState: Record<string, unknown>;
    overwrittenBy: {
        name: string;
        userId: string;
    };
    overwrittenAt: string;
}, {
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    id: string;
    workspaceId: string;
    rowId: string;
    previousState: Record<string, unknown>;
    overwrittenBy: {
        name: string;
        userId: string;
    };
    overwrittenAt: string;
}>;
export type ConflictLogEntry = z.infer<typeof ConflictLogEntry>;
export declare const ListConflictsInput: z.ZodObject<{
    workspaceId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
}, {
    workspaceId: string;
}>;
export declare const ListConflictsOutput: z.ZodObject<{
    conflicts: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        workspaceId: z.ZodString;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        previousState: z.ZodRecord<z.ZodString, z.ZodUnknown>;
        overwrittenBy: z.ZodObject<{
            userId: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            name: string;
            userId: string;
        }, {
            name: string;
            userId: string;
        }>;
        overwrittenAt: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        id: string;
        workspaceId: string;
        rowId: string;
        previousState: Record<string, unknown>;
        overwrittenBy: {
            name: string;
            userId: string;
        };
        overwrittenAt: string;
    }, {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        id: string;
        workspaceId: string;
        rowId: string;
        previousState: Record<string, unknown>;
        overwrittenBy: {
            name: string;
            userId: string;
        };
        overwrittenAt: string;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    conflicts: {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        id: string;
        workspaceId: string;
        rowId: string;
        previousState: Record<string, unknown>;
        overwrittenBy: {
            name: string;
            userId: string;
        };
        overwrittenAt: string;
    }[];
}, {
    conflicts: {
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        id: string;
        workspaceId: string;
        rowId: string;
        previousState: Record<string, unknown>;
        overwrittenBy: {
            name: string;
            userId: string;
        };
        overwrittenAt: string;
    }[];
}>;
export declare const RestoreConflictInput: z.ZodObject<{
    conflictId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    conflictId: string;
}, {
    conflictId: string;
}>;
