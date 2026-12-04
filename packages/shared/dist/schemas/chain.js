"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LegacyChainSchema = exports.ChainSummarySchema = exports.ChainBoardWire = exports.ChainFolder = exports.ChainName = exports.ChainViewport = exports.ChainBoardData = exports.ChainBoardShape = exports.ChainEdgeSchema = exports.ChainNodeSchema = exports.ChainNodeOverrides = exports.ChainOverrideRow = exports.ChainExtractRule = exports.CHAIN_ERRORS = exports.CHAIN_FOLDER_MAX = exports.CHAIN_NAME_MAX = exports.CHAIN_BOARDS_MAX_PER_WORKSPACE = exports.CHAIN_BOARD_MAX_NODES = exports.CHAIN_BOARD_MAX_BYTES = void 0;
const zod_1 = require("zod");
// ─────────────────────────────────────────────────────────
// F3-02: request-chain boards (docs/decisions/F3.md, "F3-02").
//
// One synced row per board. The wire/persisted board holds the graph and the
// two run settings; pan/zoom (`viewport`), the active chain and run results
// stay on the device and are not part of this schema.
// ─────────────────────────────────────────────────────────
/** Board wire JSON cap (a board always fits a 1 MB push chunk, alone if needed). */
exports.CHAIN_BOARD_MAX_BYTES = 512 * 1024;
exports.CHAIN_BOARD_MAX_NODES = 300;
/** Live (not deleted) boards per workspace; enforced in main (create, restore) and on the server (push). */
exports.CHAIN_BOARDS_MAX_PER_WORKSPACE = 200;
exports.CHAIN_NAME_MAX = 200;
/** UI-NAV-01: longest group ("folder") name of a chain. */
exports.CHAIN_FOLDER_MAX = 100;
/** Error code prefixes main raises on chain writes (renderer matches on them). */
exports.CHAIN_ERRORS = {
    stale: 'CHAIN_STALE',
    tooLarge: 'CHAIN_BOARD_TOO_LARGE',
    limit: 'CHAIN_LIMIT',
    notFound: 'CHAIN_NOT_FOUND',
};
const jsonBytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
exports.ChainExtractRule = zod_1.z.object({
    id: zod_1.z.string().max(100),
    /** Dot/bracket JSON path into the response body. */
    path: zod_1.z.string().max(2000),
    /** Global variable the value is written to. */
    variable: zod_1.z.string().max(500),
});
/** A params / headers row, same shape the request editor stores. */
exports.ChainOverrideRow = zod_1.z.object({
    id: zod_1.z.string().max(100),
    key: zod_1.z.string(),
    value: zod_1.z.string(),
    enabled: zod_1.z.boolean().optional(),
    description: zod_1.z.string().optional(),
    kind: zod_1.z.enum(['text', 'file']).optional(),
});
/** Chain-only data for one node; a missing field uses the saved request. */
exports.ChainNodeOverrides = zod_1.z.object({
    queryParams: zod_1.z.array(exports.ChainOverrideRow).optional(),
    headers: zod_1.z.array(exports.ChainOverrideRow).optional(),
    /** Same shape as a saved request's body. */
    body: zod_1.z.object({ type: zod_1.z.string() }).passthrough().optional(),
});
exports.ChainNodeSchema = zod_1.z.object({
    id: zod_1.z.string().max(100),
    requestId: zod_1.z.string().max(100),
    x: zod_1.z.number().finite(),
    y: zod_1.z.number().finite(),
    extracts: zod_1.z.array(exports.ChainExtractRule).max(100),
    overrides: exports.ChainNodeOverrides.optional(),
});
exports.ChainEdgeSchema = zod_1.z.object({
    id: zod_1.z.string().max(100),
    source: zod_1.z.string().max(100),
    target: zod_1.z.string().max(100),
});
/**
 * Board shape without the caps. Only main's legacy hand-over uses it on its
 * own: a pre-F3-02 board over the caps is kept as a local copy, never synced.
 * Boards of builds older than the run settings lack the two flags: they
 * default to true (the old store's defaults).
 */
exports.ChainBoardShape = zod_1.z.object({
    nodes: zod_1.z.array(exports.ChainNodeSchema),
    edges: zod_1.z.array(exports.ChainEdgeSchema),
    stopOnFailure: zod_1.z.boolean().default(true),
    failOnHttpError: zod_1.z.boolean().default(true),
});
/** The synced board: graph + run settings (no viewport). */
exports.ChainBoardData = exports.ChainBoardShape.extend({
    nodes: zod_1.z.array(exports.ChainNodeSchema).max(exports.CHAIN_BOARD_MAX_NODES, {
        message: `A chain can have at most ${exports.CHAIN_BOARD_MAX_NODES} nodes.`,
    }),
    edges: zod_1.z.array(exports.ChainEdgeSchema).max(exports.CHAIN_BOARD_MAX_NODES * 4),
}).refine((b) => jsonBytes(b) <= exports.CHAIN_BOARD_MAX_BYTES, {
    message: `A chain is larger than ${exports.CHAIN_BOARD_MAX_BYTES / 1024} KB.`,
});
/** Local-only pan/zoom of a board. */
exports.ChainViewport = zod_1.z.object({ x: zod_1.z.number().finite(), y: zod_1.z.number().finite(), zoom: zod_1.z.number().finite() });
exports.ChainName = zod_1.z.string().trim().min(1).max(exports.CHAIN_NAME_MAX);
/** One-level group name (no nesting). Groups are implicit: they exist while a live chain has the name. */
exports.ChainFolder = zod_1.z.string().trim().min(1).max(exports.CHAIN_FOLDER_MAX);
/**
 * Wire payload of a `chain_board` upsert: `{ id, name, board, folder }`. Absent
 * fields keep the stored value (server `toData`); `folder: null` clears it.
 */
exports.ChainBoardWire = zod_1.z.object({
    id: zod_1.z.string().uuid().optional(),
    name: exports.ChainName.optional(),
    board: exports.ChainBoardData.optional(),
    folder: exports.ChainFolder.nullable().optional(),
});
/** What `chain:list` returns per board (summaries only, never the graph). */
exports.ChainSummarySchema = zod_1.z.object({
    id: zod_1.z.string(),
    workspaceId: zod_1.z.string(),
    name: zod_1.z.string(),
    updatedAt: zod_1.z.number().int(),
    nodeCount: zod_1.z.number().int(),
    edgeCount: zod_1.z.number().int(),
    /** Group name; null or absent = ungrouped. */
    folder: zod_1.z.string().nullable().optional(),
    /** Kept on this device only (over the caps, or refused by the server's 200 cap); not synced. */
    localOnly: zod_1.z.boolean().optional(),
});
/**
 * One chain of the pre-F3-02 renderer store (localStorage
 * `volt:chain-boards`), as handed to `chain:importLegacy`. Validated per
 * chain in main; an invalid chain is skipped, never half-written.
 */
exports.LegacyChainSchema = zod_1.z.object({
    id: zod_1.z.string().min(1).max(200),
    workspaceId: zod_1.z.string().min(1).max(100),
    /** Repaired in main (a number becomes text, anything else a default name). */
    name: zod_1.z.unknown(),
    createdAt: zod_1.z.number().optional(),
    updatedAt: zod_1.z.number().optional(),
    board: zod_1.z.unknown(),
});
//# sourceMappingURL=chain.js.map