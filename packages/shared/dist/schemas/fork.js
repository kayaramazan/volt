"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForkMergeOutput = exports.ForkMergeInput = exports.ForkResolution = exports.ForkDiff = exports.ForkDiffGroup = exports.ForkDiffQuery = exports.ForkPreview = exports.ForkSubfolderCount = exports.ForkPreviewRow = exports.ForkRowStatus = exports.ForkPreviewInput = exports.ForkDirection = exports.ForkStatus = exports.ForkList = exports.ForkView = exports.ForkCreateInput = exports.FORK_ROW_GROUP = exports.forkGroupNames = exports.FORK_GROUPS = exports.ForkTable = exports.COLLECTION_FIELD_GROUPS = exports.FORK_REQUEST_GROUPS = exports.REQUEST_FIELD_GROUPS = exports.MERGE_MAX_RESOLUTIONS = exports.FORK_LIST_MAX = exports.MERGE_MAX_ROWS = exports.FORK_MAX_PER_WORKSPACE = exports.FORK_MAX_ROWS = void 0;
exports.canonicalJson = canonicalJson;
exports.groupHash = groupHash;
exports.hashGroup = hashGroup;
exports.hashGroups = hashGroups;
const zod_1 = require("zod");
// F6-03 fork and merge (docs/decisions/F6.md, F6b). A fork is a server-side
// copy of a collection subtree into another team workspace of the same
// company; merge is a 3-way compare by field-group hash. The groups below are
// the F4-04 request groups (moved here from the desktop) plus `place`, and the
// collection groups. Hashing is pure JS (no node:crypto) so the desktop and the
// backend compute identical values.
const uuid = zod_1.z.string().uuid();
// ─────────────────────────────────────────────────────────
// Caps
// ─────────────────────────────────────────────────────────
/** Rows (folders + requests) one fork copy may hold. */
exports.FORK_MAX_ROWS = 2_000;
/** Forks per source workspace. */
exports.FORK_MAX_PER_WORKSPACE = 20;
/** Changed rows one merge may touch (and one preview lists). */
exports.MERGE_MAX_ROWS = 500;
/** Forks listed per workspace (as source and as fork side together). */
exports.FORK_LIST_MAX = 100;
/** Resolutions one merge may carry. */
exports.MERGE_MAX_RESOLUTIONS = 5_000;
// ─────────────────────────────────────────────────────────
// Field groups
// ─────────────────────────────────────────────────────────
/** F4-04 request groups, in display order. `address` keeps the URL and its tables together. */
exports.REQUEST_FIELD_GROUPS = {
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
};
/** Request groups used by merge: the F4 ten plus `place` (folder and order). */
exports.FORK_REQUEST_GROUPS = {
    ...exports.REQUEST_FIELD_GROUPS,
    place: ['collectionId', 'sortOrder'],
};
/** Collection (folder) groups used by merge. `place` = parent folder and order. */
exports.COLLECTION_FIELD_GROUPS = {
    name: ['name'],
    description: ['description'],
    variables: ['variables'],
    auth: ['auth'],
    headers: ['headers'],
    mocks: ['mocks'],
    place: ['parentId', 'sortOrder'],
};
exports.ForkTable = zod_1.z.enum(['collection', 'request']);
exports.FORK_GROUPS = {
    request: exports.FORK_REQUEST_GROUPS,
    collection: exports.COLLECTION_FIELD_GROUPS,
};
const forkGroupNames = (table) => Object.keys(exports.FORK_GROUPS[table]);
exports.forkGroupNames = forkGroupNames;
/** Pseudo group of a delete-versus-change conflict (resolution `group`). */
exports.FORK_ROW_GROUP = '_row';
/** JSON with object keys sorted (Postgres jsonb reorders keys). Strings are JSON-escaped. */
function canonicalJson(v) {
    if (Array.isArray(v))
        return `[${v.map(canonicalJson).join(',')}]`;
    if (v && typeof v === 'object') {
        const o = v;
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
function groupHash(text) {
    let h = FNV_OFFSET;
    for (const b of new TextEncoder().encode(text)) {
        h ^= BigInt(b);
        h = (h * FNV_PRIME) & MASK64;
    }
    return h.toString(16).padStart(16, '0');
}
/** Hash of one group of a row whose columns hold parsed values (not JSON strings). */
function hashGroup(table, row, group) {
    const cols = exports.FORK_GROUPS[table][group] ?? [];
    return groupHash(cols.map((c) => canonicalJson(row[c])).join('\u0000'));
}
/** Hash of every group of a row. */
function hashGroups(table, row) {
    const out = {};
    for (const g of (0, exports.forkGroupNames)(table))
        out[g] = hashGroup(table, row, g);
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
exports.ForkCreateInput = zod_1.z.object({
    sourceWorkspaceId: uuid,
    collectionId: uuid,
    targetWorkspaceId: uuid,
    forkId: uuid.optional(),
});
exports.ForkView = zod_1.z.object({
    id: uuid,
    /** null = the source workspace was hard-deleted. */
    sourceWorkspaceId: uuid.nullable(),
    sourceCollectionId: uuid,
    forkWorkspaceId: uuid,
    forkCollectionId: uuid,
    /** Names; null when the caller has no access to that workspace (or it is gone). */
    sourceWorkspaceName: zod_1.z.string().nullable(),
    forkWorkspaceName: zod_1.z.string().nullable(),
    /** Current name of the fork's root folder. */
    name: zod_1.z.string().nullable(),
    /** The source is gone (workspace or root folder deleted): merge is refused. */
    detached: zod_1.z.boolean(),
    createdAt: zod_1.z.string(),
    lastSyncedAt: zod_1.z.string(),
});
exports.ForkList = zod_1.z.object({ items: zod_1.z.array(exports.ForkView) });
/** `GET /sync/forks/:id`: the fork plus how far apart the two sides are. */
exports.ForkStatus = exports.ForkView.extend({
    /** Rows changed on the source side (or added there) that the fork has not taken. */
    behind: zod_1.z.number().int(),
    /** Rows changed on the fork side (or added there) that the source has not taken. */
    ahead: zod_1.z.number().int(),
    /** Rows changed on both sides to different values (or delete versus change). */
    conflicts: zod_1.z.number().int(),
});
exports.ForkDirection = zod_1.z.enum(['toSource', 'fromSource']);
/**
 * `scopeCollectionId` (preview, diff, merge): a folder inside the fork root,
 * given as its source-side id, its fork-side id, or a preview row id. Only
 * rows in that subtree are compared and merged. Omitted = the whole fork.
 */
exports.ForkPreviewInput = zod_1.z.object({ direction: exports.ForkDirection, scopeCollectionId: uuid.optional() });
exports.ForkRowStatus = zod_1.z.enum(['added', 'changed', 'deleted', 'conflict']);
exports.ForkPreviewRow = zod_1.z.object({
    /** The pair key: the row's id on the source side (a derived id for a row that exists only on the fork). Use it in diff and resolutions. */
    rowId: uuid,
    table: exports.ForkTable,
    name: zod_1.z.string(),
    status: exports.ForkRowStatus,
    /** Groups the merge will apply to the target. */
    groups: zod_1.z.array(zod_1.z.string()),
    /** Groups (or `_row`) that need a pick before the merge may run. */
    conflicts: zod_1.z.array(zod_1.z.string()),
});
exports.ForkSubfolderCount = zod_1.z.object({ rowId: uuid, name: zod_1.z.string(), count: zod_1.z.number().int() });
exports.ForkPreview = zod_1.z.object({
    direction: exports.ForkDirection,
    /** Send both back to `merge`; a move on either side answers 409 MERGE_STALE. */
    sourceRevision: zod_1.z.string(),
    forkRevision: zod_1.z.string(),
    /** First MERGE_MAX_ROWS changed rows (folders first, then by name). */
    rows: zod_1.z.array(exports.ForkPreviewRow),
    /** Changed rows in all. Over MERGE_MAX_ROWS the merge answers 422 MERGE_TOO_LARGE. */
    total: zod_1.z.number().int(),
    tooLarge: zod_1.z.boolean(),
    /** Conflict groups in all (every one needs a resolution). */
    conflictCount: zod_1.z.number().int(),
    /** When `tooLarge`: the top-level subfolders (of the scope, or the fork root) with their changed-row counts, largest first, at most 50. `rowId` = the scope root itself for rows directly inside it. */
    subfolders: zod_1.z.array(exports.ForkSubfolderCount).optional(),
});
exports.ForkDiffQuery = zod_1.z.object({ rowId: uuid, scopeCollectionId: uuid.optional() });
exports.ForkDiffGroup = zod_1.z.object({
    group: zod_1.z.string(),
    /** Column values of this group on each side (parsed JSON). */
    source: zod_1.z.record(zod_1.z.unknown()),
    fork: zod_1.z.record(zod_1.z.unknown()),
});
exports.ForkDiff = zod_1.z.object({
    rowId: uuid,
    table: exports.ForkTable,
    name: zod_1.z.string(),
    /** Conflicting groups only. */
    groups: zod_1.z.array(exports.ForkDiffGroup),
    /** Delete versus change: which side deleted the row. */
    deletedOn: zod_1.z.enum(['source', 'fork']).nullable(),
});
exports.ForkResolution = zod_1.z.object({
    rowId: uuid,
    /** A group name, or `_row` for delete versus change. */
    group: zod_1.z.string().min(1).max(40),
    /** Which side's state wins. */
    pick: zod_1.z.enum(['fork', 'source']),
});
exports.ForkMergeInput = zod_1.z.object({
    direction: exports.ForkDirection,
    sourceRevision: zod_1.z.string().regex(/^\d{1,19}$/),
    forkRevision: zod_1.z.string().regex(/^\d{1,19}$/),
    resolutions: zod_1.z.array(exports.ForkResolution).max(exports.MERGE_MAX_RESOLUTIONS).default([]),
    /** See ForkPreviewInput. Send the same scope as the preview. */
    scopeCollectionId: uuid.optional(),
});
exports.ForkMergeOutput = zod_1.z.object({
    added: zod_1.z.number().int(),
    changed: zod_1.z.number().int(),
    deleted: zod_1.z.number().int(),
    /** Revisions of both workspaces after the merge (pull the target workspace). */
    sourceRevision: zod_1.z.string(),
    forkRevision: zod_1.z.string(),
});
//# sourceMappingURL=fork.js.map