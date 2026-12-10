import { z } from 'zod';
/** Rows (folders + requests) one fork copy may hold. */
export declare const FORK_MAX_ROWS = 2000;
/** Forks per source workspace. */
export declare const FORK_MAX_PER_WORKSPACE = 20;
/** Changed rows one merge may touch (and one preview lists). */
export declare const MERGE_MAX_ROWS = 500;
/** Forks listed per workspace (as source and as fork side together). */
export declare const FORK_LIST_MAX = 100;
/** Resolutions one merge may carry. */
export declare const MERGE_MAX_RESOLUTIONS = 5000;
/** F4-04 request groups, in display order. `address` keeps the URL and its tables together. */
export declare const REQUEST_FIELD_GROUPS: {
    readonly name: readonly ["name"];
    readonly method: readonly ["method"];
    readonly address: readonly ["url", "queryParams", "pathVariables"];
    readonly headers: readonly ["headers"];
    readonly body: readonly ["bodyType", "body"];
    readonly auth: readonly ["auth"];
    readonly preRequestScript: readonly ["preRequestScript"];
    readonly postResponseScript: readonly ["postResponseScript"];
    readonly description: readonly ["description"];
    readonly examples: readonly ["examples"];
};
/** Request groups used by merge: the F4 ten plus `place` (folder and order). */
export declare const FORK_REQUEST_GROUPS: {
    readonly place: readonly ["collectionId", "sortOrder"];
    readonly name: readonly ["name"];
    readonly method: readonly ["method"];
    readonly address: readonly ["url", "queryParams", "pathVariables"];
    readonly headers: readonly ["headers"];
    readonly body: readonly ["bodyType", "body"];
    readonly auth: readonly ["auth"];
    readonly preRequestScript: readonly ["preRequestScript"];
    readonly postResponseScript: readonly ["postResponseScript"];
    readonly description: readonly ["description"];
    readonly examples: readonly ["examples"];
};
/** Collection (folder) groups used by merge. `place` = parent folder and order. */
export declare const COLLECTION_FIELD_GROUPS: {
    readonly name: readonly ["name"];
    readonly description: readonly ["description"];
    readonly variables: readonly ["variables"];
    readonly auth: readonly ["auth"];
    readonly headers: readonly ["headers"];
    readonly mocks: readonly ["mocks"];
    readonly place: readonly ["parentId", "sortOrder"];
};
export declare const ForkTable: z.ZodEnum<["collection", "request"]>;
export type ForkTable = z.infer<typeof ForkTable>;
export declare const FORK_GROUPS: {
    readonly request: {
        readonly place: readonly ["collectionId", "sortOrder"];
        readonly name: readonly ["name"];
        readonly method: readonly ["method"];
        readonly address: readonly ["url", "queryParams", "pathVariables"];
        readonly headers: readonly ["headers"];
        readonly body: readonly ["bodyType", "body"];
        readonly auth: readonly ["auth"];
        readonly preRequestScript: readonly ["preRequestScript"];
        readonly postResponseScript: readonly ["postResponseScript"];
        readonly description: readonly ["description"];
        readonly examples: readonly ["examples"];
    };
    readonly collection: {
        readonly name: readonly ["name"];
        readonly description: readonly ["description"];
        readonly variables: readonly ["variables"];
        readonly auth: readonly ["auth"];
        readonly headers: readonly ["headers"];
        readonly mocks: readonly ["mocks"];
        readonly place: readonly ["parentId", "sortOrder"];
    };
};
export declare const forkGroupNames: (table: ForkTable) => string[];
/** Pseudo group of a delete-versus-change conflict (resolution `group`). */
export declare const FORK_ROW_GROUP: "_row";
/** JSON with object keys sorted (Postgres jsonb reorders keys). Strings are JSON-escaped. */
export declare function canonicalJson(v: unknown): string;
/** Stable 8-byte hash (FNV-1a 64) of a string, as 16 lowercase hex chars. */
export declare function groupHash(text: string): string;
/** Hash of one group of a row whose columns hold parsed values (not JSON strings). */
export declare function hashGroup(table: ForkTable, row: Record<string, unknown>, group: string): string;
/** Hash of every group of a row. */
export declare function hashGroups(table: ForkTable, row: Record<string, unknown>): Record<string, string>;
/**
 * `POST /sync/forks`. `forkId` (optional) makes a retry idempotent: the same id
 * with the same arguments returns the fork already made. Without it the server
 * generates one.
 */
export declare const ForkCreateInput: z.ZodObject<{
    sourceWorkspaceId: z.ZodString;
    collectionId: z.ZodString;
    targetWorkspaceId: z.ZodString;
    forkId: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    collectionId: string;
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
    forkId?: string | undefined;
}, {
    collectionId: string;
    sourceWorkspaceId: string;
    targetWorkspaceId: string;
    forkId?: string | undefined;
}>;
export type ForkCreateInput = z.infer<typeof ForkCreateInput>;
export declare const ForkView: z.ZodObject<{
    id: z.ZodString;
    /** null = the source workspace was hard-deleted. */
    sourceWorkspaceId: z.ZodNullable<z.ZodString>;
    sourceCollectionId: z.ZodString;
    forkWorkspaceId: z.ZodString;
    forkCollectionId: z.ZodString;
    /** Names; null when the caller has no access to that workspace (or it is gone). */
    sourceWorkspaceName: z.ZodNullable<z.ZodString>;
    forkWorkspaceName: z.ZodNullable<z.ZodString>;
    /** Current name of the fork's root folder. */
    name: z.ZodNullable<z.ZodString>;
    /** The source is gone (workspace or root folder deleted): merge is refused. */
    detached: z.ZodBoolean;
    createdAt: z.ZodString;
    lastSyncedAt: z.ZodString;
}, "strip", z.ZodTypeAny, {
    name: string | null;
    id: string;
    createdAt: string;
    sourceWorkspaceId: string | null;
    sourceCollectionId: string;
    forkWorkspaceId: string;
    forkCollectionId: string;
    sourceWorkspaceName: string | null;
    forkWorkspaceName: string | null;
    detached: boolean;
    lastSyncedAt: string;
}, {
    name: string | null;
    id: string;
    createdAt: string;
    sourceWorkspaceId: string | null;
    sourceCollectionId: string;
    forkWorkspaceId: string;
    forkCollectionId: string;
    sourceWorkspaceName: string | null;
    forkWorkspaceName: string | null;
    detached: boolean;
    lastSyncedAt: string;
}>;
export type ForkView = z.infer<typeof ForkView>;
export declare const ForkList: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        /** null = the source workspace was hard-deleted. */
        sourceWorkspaceId: z.ZodNullable<z.ZodString>;
        sourceCollectionId: z.ZodString;
        forkWorkspaceId: z.ZodString;
        forkCollectionId: z.ZodString;
        /** Names; null when the caller has no access to that workspace (or it is gone). */
        sourceWorkspaceName: z.ZodNullable<z.ZodString>;
        forkWorkspaceName: z.ZodNullable<z.ZodString>;
        /** Current name of the fork's root folder. */
        name: z.ZodNullable<z.ZodString>;
        /** The source is gone (workspace or root folder deleted): merge is refused. */
        detached: z.ZodBoolean;
        createdAt: z.ZodString;
        lastSyncedAt: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        name: string | null;
        id: string;
        createdAt: string;
        sourceWorkspaceId: string | null;
        sourceCollectionId: string;
        forkWorkspaceId: string;
        forkCollectionId: string;
        sourceWorkspaceName: string | null;
        forkWorkspaceName: string | null;
        detached: boolean;
        lastSyncedAt: string;
    }, {
        name: string | null;
        id: string;
        createdAt: string;
        sourceWorkspaceId: string | null;
        sourceCollectionId: string;
        forkWorkspaceId: string;
        forkCollectionId: string;
        sourceWorkspaceName: string | null;
        forkWorkspaceName: string | null;
        detached: boolean;
        lastSyncedAt: string;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    items: {
        name: string | null;
        id: string;
        createdAt: string;
        sourceWorkspaceId: string | null;
        sourceCollectionId: string;
        forkWorkspaceId: string;
        forkCollectionId: string;
        sourceWorkspaceName: string | null;
        forkWorkspaceName: string | null;
        detached: boolean;
        lastSyncedAt: string;
    }[];
}, {
    items: {
        name: string | null;
        id: string;
        createdAt: string;
        sourceWorkspaceId: string | null;
        sourceCollectionId: string;
        forkWorkspaceId: string;
        forkCollectionId: string;
        sourceWorkspaceName: string | null;
        forkWorkspaceName: string | null;
        detached: boolean;
        lastSyncedAt: string;
    }[];
}>;
export type ForkList = z.infer<typeof ForkList>;
/** `GET /sync/forks/:id`: the fork plus how far apart the two sides are. */
export declare const ForkStatus: z.ZodObject<{
    id: z.ZodString;
    /** null = the source workspace was hard-deleted. */
    sourceWorkspaceId: z.ZodNullable<z.ZodString>;
    sourceCollectionId: z.ZodString;
    forkWorkspaceId: z.ZodString;
    forkCollectionId: z.ZodString;
    /** Names; null when the caller has no access to that workspace (or it is gone). */
    sourceWorkspaceName: z.ZodNullable<z.ZodString>;
    forkWorkspaceName: z.ZodNullable<z.ZodString>;
    /** Current name of the fork's root folder. */
    name: z.ZodNullable<z.ZodString>;
    /** The source is gone (workspace or root folder deleted): merge is refused. */
    detached: z.ZodBoolean;
    createdAt: z.ZodString;
    lastSyncedAt: z.ZodString;
} & {
    /** Rows changed on the source side (or added there) that the fork has not taken. */
    behind: z.ZodNumber;
    /** Rows changed on the fork side (or added there) that the source has not taken. */
    ahead: z.ZodNumber;
    /** Rows changed on both sides to different values (or delete versus change). */
    conflicts: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    name: string | null;
    id: string;
    createdAt: string;
    sourceWorkspaceId: string | null;
    sourceCollectionId: string;
    forkWorkspaceId: string;
    forkCollectionId: string;
    sourceWorkspaceName: string | null;
    forkWorkspaceName: string | null;
    detached: boolean;
    lastSyncedAt: string;
    behind: number;
    ahead: number;
    conflicts: number;
}, {
    name: string | null;
    id: string;
    createdAt: string;
    sourceWorkspaceId: string | null;
    sourceCollectionId: string;
    forkWorkspaceId: string;
    forkCollectionId: string;
    sourceWorkspaceName: string | null;
    forkWorkspaceName: string | null;
    detached: boolean;
    lastSyncedAt: string;
    behind: number;
    ahead: number;
    conflicts: number;
}>;
export type ForkStatus = z.infer<typeof ForkStatus>;
export declare const ForkDirection: z.ZodEnum<["toSource", "fromSource"]>;
export type ForkDirection = z.infer<typeof ForkDirection>;
/**
 * `scopeCollectionId` (preview, diff, merge): a folder inside the fork root,
 * given as its source-side id, its fork-side id, or a preview row id. Only
 * rows in that subtree are compared and merged. Omitted = the whole fork.
 */
export declare const ForkPreviewInput: z.ZodObject<{
    direction: z.ZodEnum<["toSource", "fromSource"]>;
    scopeCollectionId: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    direction: "toSource" | "fromSource";
    scopeCollectionId?: string | undefined;
}, {
    direction: "toSource" | "fromSource";
    scopeCollectionId?: string | undefined;
}>;
export type ForkPreviewInput = z.infer<typeof ForkPreviewInput>;
export declare const ForkRowStatus: z.ZodEnum<["added", "changed", "deleted", "conflict"]>;
export type ForkRowStatus = z.infer<typeof ForkRowStatus>;
export declare const ForkPreviewRow: z.ZodObject<{
    /** The pair key: the row's id on the source side (a derived id for a row that exists only on the fork). Use it in diff and resolutions. */
    rowId: z.ZodString;
    table: z.ZodEnum<["collection", "request"]>;
    name: z.ZodString;
    status: z.ZodEnum<["added", "changed", "deleted", "conflict"]>;
    /** Groups the merge will apply to the target. */
    groups: z.ZodArray<z.ZodString, "many">;
    /** Groups (or `_row`) that need a pick before the merge may run. */
    conflicts: z.ZodArray<z.ZodString, "many">;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection";
    status: "added" | "changed" | "deleted" | "conflict";
    name: string;
    rowId: string;
    conflicts: string[];
    groups: string[];
}, {
    table: "request" | "collection";
    status: "added" | "changed" | "deleted" | "conflict";
    name: string;
    rowId: string;
    conflicts: string[];
    groups: string[];
}>;
export type ForkPreviewRow = z.infer<typeof ForkPreviewRow>;
export declare const ForkSubfolderCount: z.ZodObject<{
    rowId: z.ZodString;
    name: z.ZodString;
    count: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    name: string;
    count: number;
    rowId: string;
}, {
    name: string;
    count: number;
    rowId: string;
}>;
export type ForkSubfolderCount = z.infer<typeof ForkSubfolderCount>;
export declare const ForkPreview: z.ZodObject<{
    direction: z.ZodEnum<["toSource", "fromSource"]>;
    /** Send both back to `merge`; a move on either side answers 409 MERGE_STALE. */
    sourceRevision: z.ZodString;
    forkRevision: z.ZodString;
    /** First MERGE_MAX_ROWS changed rows (folders first, then by name). */
    rows: z.ZodArray<z.ZodObject<{
        /** The pair key: the row's id on the source side (a derived id for a row that exists only on the fork). Use it in diff and resolutions. */
        rowId: z.ZodString;
        table: z.ZodEnum<["collection", "request"]>;
        name: z.ZodString;
        status: z.ZodEnum<["added", "changed", "deleted", "conflict"]>;
        /** Groups the merge will apply to the target. */
        groups: z.ZodArray<z.ZodString, "many">;
        /** Groups (or `_row`) that need a pick before the merge may run. */
        conflicts: z.ZodArray<z.ZodString, "many">;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection";
        status: "added" | "changed" | "deleted" | "conflict";
        name: string;
        rowId: string;
        conflicts: string[];
        groups: string[];
    }, {
        table: "request" | "collection";
        status: "added" | "changed" | "deleted" | "conflict";
        name: string;
        rowId: string;
        conflicts: string[];
        groups: string[];
    }>, "many">;
    /** Changed rows in all. Over MERGE_MAX_ROWS the merge answers 422 MERGE_TOO_LARGE. */
    total: z.ZodNumber;
    tooLarge: z.ZodBoolean;
    /** Conflict groups in all (every one needs a resolution). */
    conflictCount: z.ZodNumber;
    /** When `tooLarge`: the top-level subfolders (of the scope, or the fork root) with their changed-row counts, largest first, at most 50. `rowId` = the scope root itself for rows directly inside it. */
    subfolders: z.ZodOptional<z.ZodArray<z.ZodObject<{
        rowId: z.ZodString;
        name: z.ZodString;
        count: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        name: string;
        count: number;
        rowId: string;
    }, {
        name: string;
        count: number;
        rowId: string;
    }>, "many">>;
}, "strip", z.ZodTypeAny, {
    sourceRevision: string;
    direction: "toSource" | "fromSource";
    forkRevision: string;
    rows: {
        table: "request" | "collection";
        status: "added" | "changed" | "deleted" | "conflict";
        name: string;
        rowId: string;
        conflicts: string[];
        groups: string[];
    }[];
    total: number;
    tooLarge: boolean;
    conflictCount: number;
    subfolders?: {
        name: string;
        count: number;
        rowId: string;
    }[] | undefined;
}, {
    sourceRevision: string;
    direction: "toSource" | "fromSource";
    forkRevision: string;
    rows: {
        table: "request" | "collection";
        status: "added" | "changed" | "deleted" | "conflict";
        name: string;
        rowId: string;
        conflicts: string[];
        groups: string[];
    }[];
    total: number;
    tooLarge: boolean;
    conflictCount: number;
    subfolders?: {
        name: string;
        count: number;
        rowId: string;
    }[] | undefined;
}>;
export type ForkPreview = z.infer<typeof ForkPreview>;
export declare const ForkDiffQuery: z.ZodObject<{
    rowId: z.ZodString;
    scopeCollectionId: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    rowId: string;
    scopeCollectionId?: string | undefined;
}, {
    rowId: string;
    scopeCollectionId?: string | undefined;
}>;
export type ForkDiffQuery = z.infer<typeof ForkDiffQuery>;
export declare const ForkDiffGroup: z.ZodObject<{
    group: z.ZodString;
    /** Column values of this group on each side (parsed JSON). */
    source: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    fork: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strip", z.ZodTypeAny, {
    group: string;
    source: Record<string, unknown>;
    fork: Record<string, unknown>;
}, {
    group: string;
    source: Record<string, unknown>;
    fork: Record<string, unknown>;
}>;
export type ForkDiffGroup = z.infer<typeof ForkDiffGroup>;
export declare const ForkDiff: z.ZodObject<{
    rowId: z.ZodString;
    table: z.ZodEnum<["collection", "request"]>;
    name: z.ZodString;
    /** Conflicting groups only. */
    groups: z.ZodArray<z.ZodObject<{
        group: z.ZodString;
        /** Column values of this group on each side (parsed JSON). */
        source: z.ZodRecord<z.ZodString, z.ZodUnknown>;
        fork: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    }, "strip", z.ZodTypeAny, {
        group: string;
        source: Record<string, unknown>;
        fork: Record<string, unknown>;
    }, {
        group: string;
        source: Record<string, unknown>;
        fork: Record<string, unknown>;
    }>, "many">;
    /** Delete versus change: which side deleted the row. */
    deletedOn: z.ZodNullable<z.ZodEnum<["source", "fork"]>>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection";
    name: string;
    rowId: string;
    groups: {
        group: string;
        source: Record<string, unknown>;
        fork: Record<string, unknown>;
    }[];
    deletedOn: "source" | "fork" | null;
}, {
    table: "request" | "collection";
    name: string;
    rowId: string;
    groups: {
        group: string;
        source: Record<string, unknown>;
        fork: Record<string, unknown>;
    }[];
    deletedOn: "source" | "fork" | null;
}>;
export type ForkDiff = z.infer<typeof ForkDiff>;
export declare const ForkResolution: z.ZodObject<{
    rowId: z.ZodString;
    /** A group name, or `_row` for delete versus change. */
    group: z.ZodString;
    /** Which side's state wins. */
    pick: z.ZodEnum<["fork", "source"]>;
}, "strip", z.ZodTypeAny, {
    rowId: string;
    group: string;
    pick: "source" | "fork";
}, {
    rowId: string;
    group: string;
    pick: "source" | "fork";
}>;
export type ForkResolution = z.infer<typeof ForkResolution>;
export declare const ForkMergeInput: z.ZodObject<{
    direction: z.ZodEnum<["toSource", "fromSource"]>;
    sourceRevision: z.ZodString;
    forkRevision: z.ZodString;
    resolutions: z.ZodDefault<z.ZodArray<z.ZodObject<{
        rowId: z.ZodString;
        /** A group name, or `_row` for delete versus change. */
        group: z.ZodString;
        /** Which side's state wins. */
        pick: z.ZodEnum<["fork", "source"]>;
    }, "strip", z.ZodTypeAny, {
        rowId: string;
        group: string;
        pick: "source" | "fork";
    }, {
        rowId: string;
        group: string;
        pick: "source" | "fork";
    }>, "many">>;
    /** See ForkPreviewInput. Send the same scope as the preview. */
    scopeCollectionId: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    sourceRevision: string;
    direction: "toSource" | "fromSource";
    forkRevision: string;
    resolutions: {
        rowId: string;
        group: string;
        pick: "source" | "fork";
    }[];
    scopeCollectionId?: string | undefined;
}, {
    sourceRevision: string;
    direction: "toSource" | "fromSource";
    forkRevision: string;
    scopeCollectionId?: string | undefined;
    resolutions?: {
        rowId: string;
        group: string;
        pick: "source" | "fork";
    }[] | undefined;
}>;
export type ForkMergeInput = z.input<typeof ForkMergeInput>;
export declare const ForkMergeOutput: z.ZodObject<{
    added: z.ZodNumber;
    changed: z.ZodNumber;
    deleted: z.ZodNumber;
    /** Revisions of both workspaces after the merge (pull the target workspace). */
    sourceRevision: z.ZodString;
    forkRevision: z.ZodString;
}, "strip", z.ZodTypeAny, {
    sourceRevision: string;
    added: number;
    changed: number;
    deleted: number;
    forkRevision: string;
}, {
    sourceRevision: string;
    added: number;
    changed: number;
    deleted: number;
    forkRevision: string;
}>;
export type ForkMergeOutput = z.infer<typeof ForkMergeOutput>;
