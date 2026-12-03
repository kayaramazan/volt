import { z } from 'zod';
export declare const SyncTable: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
export type SyncTable = z.infer<typeof SyncTable>;
/** What a pull without `tables` returns (exactly what pre-F3 desktops get). */
export declare const LEGACY_SYNC_TABLES: readonly ["collection", "request", "environment"];
/**
 * Sync protocol version this backend speaks (pull `syncVersion`). A backend
 * that omits it counts as 1; the desktop sends registry tables only at >= 3.
 */
export declare const SYNC_VERSION = 3;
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
    op: "upsert";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    data: Record<string, unknown>;
}, {
    op: "upsert";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    data: Record<string, unknown>;
}>, z.ZodObject<{
    op: z.ZodLiteral<"delete">;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    op: "delete";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
}, {
    op: "delete";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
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
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    }, {
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    }>, z.ZodObject<{
        op: z.ZodLiteral<"delete">;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }, {
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }>]>, "many">;
    refusals: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
    baseRevision: string;
    changes: ({
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    } | {
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    })[];
    refusals?: boolean | undefined;
}, {
    workspaceId: string;
    baseRevision: string;
    changes: ({
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    } | {
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    })[];
    refusals?: boolean | undefined;
}>;
export type SyncPushInput = z.infer<typeof SyncPushInput>;
/** Plan limit keys a sync push can hit (subset of PlanLimitKey). */
export declare const SyncRowLimitKey: z.ZodEnum<["requestsPerWorkspace", "chainBoardsPerWorkspace", "mocksPerCollection"]>;
export type SyncRowLimitKey = z.infer<typeof SyncRowLimitKey>;
export declare const SyncRefusedRow: z.ZodObject<{
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    limit: z.ZodEnum<["requestsPerWorkspace", "chainBoardsPerWorkspace", "mocksPerCollection"]>;
    max: z.ZodNumber;
    plan: z.ZodString;
}, "strip", z.ZodTypeAny, {
    plan: string;
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection";
    max: number;
}, {
    plan: string;
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection";
    max: number;
}>;
export type SyncRefusedRow = z.infer<typeof SyncRefusedRow>;
export declare const SyncPushOutput: z.ZodObject<{
    newRevision: z.ZodString;
    applied: z.ZodArray<z.ZodObject<{
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        revision: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        revision: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }, {
        revision: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }>, "many">;
    refused: z.ZodOptional<z.ZodArray<z.ZodObject<{
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        limit: z.ZodEnum<["requestsPerWorkspace", "chainBoardsPerWorkspace", "mocksPerCollection"]>;
        max: z.ZodNumber;
        plan: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        plan: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection";
        max: number;
    }, {
        plan: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection";
        max: number;
    }>, "many">>;
}, "strip", z.ZodTypeAny, {
    newRevision: string;
    applied: {
        revision: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }[];
    refused?: {
        plan: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection";
        max: number;
    }[] | undefined;
}, {
    newRevision: string;
    applied: {
        revision: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }[];
    refused?: {
        plan: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        limit: "requestsPerWorkspace" | "chainBoardsPerWorkspace" | "mocksPerCollection";
        max: number;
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
export declare const FetchedChange: z.ZodDiscriminatedUnion<"op", [z.ZodObject<{
    op: z.ZodLiteral<"upsert">;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    revision: z.ZodString;
    data: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strip", z.ZodTypeAny, {
    revision: string;
    op: "upsert";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    data: Record<string, unknown>;
}, {
    revision: string;
    op: "upsert";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    data: Record<string, unknown>;
}>, z.ZodObject<{
    op: z.ZodLiteral<"delete">;
    table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
    rowId: z.ZodString;
    revision: z.ZodString;
}, "strip", z.ZodTypeAny, {
    revision: string;
    op: "delete";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
}, {
    revision: string;
    op: "delete";
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
}>]>;
export type FetchedChange = z.infer<typeof FetchedChange>;
export declare const SyncPullOutput: z.ZodObject<{
    currentRevision: z.ZodString;
    changes: z.ZodArray<z.ZodDiscriminatedUnion<"op", [z.ZodObject<{
        op: z.ZodLiteral<"upsert">;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        revision: z.ZodString;
        data: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, "strip", z.ZodTypeAny, {
        revision: string;
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    }, {
        revision: string;
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    }>, z.ZodObject<{
        op: z.ZodLiteral<"delete">;
        table: z.ZodEnum<["collection", "request", "environment", "history", "globals", "chain_board"]>;
        rowId: z.ZodString;
        revision: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        revision: string;
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }, {
        revision: string;
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    }>]>, "many">;
    syncVersion: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    currentRevision: string;
    changes: ({
        revision: string;
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    } | {
        revision: string;
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
    })[];
    syncVersion?: number | undefined;
}, {
    currentRevision: string;
    changes: ({
        revision: string;
        op: "upsert";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        data: Record<string, unknown>;
    } | {
        revision: string;
        op: "delete";
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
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
    id: string;
    workspaceId: string;
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
    rowId: string;
    previousState: Record<string, unknown>;
    overwrittenBy: {
        name: string;
        userId: string;
    };
    overwrittenAt: string;
}, {
    id: string;
    workspaceId: string;
    table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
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
        id: string;
        workspaceId: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
        rowId: string;
        previousState: Record<string, unknown>;
        overwrittenBy: {
            name: string;
            userId: string;
        };
        overwrittenAt: string;
    }, {
        id: string;
        workspaceId: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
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
        id: string;
        workspaceId: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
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
        id: string;
        workspaceId: string;
        table: "request" | "collection" | "environment" | "history" | "globals" | "chain_board";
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
