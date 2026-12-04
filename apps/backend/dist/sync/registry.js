"use strict";
// F3-00: one descriptor per synced table added after F2 (docs/decisions/F3.md).
//
// `collection`, `request`, `environment` and `history` keep their
// hand-written branches in SyncService. Every other SyncTable goes through
// the `default:` branch of upsertRow/deleteRow and the pull loop, driven by
// these descriptors. Adding a type = a Prisma model + one entry below (and
// the matching desktop descriptor in apps/desktop/electron/core/sync/registry.ts).
Object.defineProperty(exports, "__esModule", { value: true });
exports.SERVER_SYNC_REGISTRY = exports.chainBoardDescriptor = exports.globalsDescriptor = void 0;
exports.serverDescriptorFor = serverDescriptorFor;
const shared_1 = require("@volt/shared");
const scrub_variables_1 = require("./scrub-variables");
/** F3-01: one row per workspace; values of secret variables never stored. */
exports.globalsDescriptor = {
    table: 'globals',
    model: (tx) => tx.workspaceGlobals,
    parse: shared_1.WorkspaceGlobalsData,
    toData: (d, existing) => ({
        variables: (0, scrub_variables_1.scrubVariables)(d.variables ?? existing?.variables ?? []),
    }),
    toWire: (row) => ({ id: row.id, variables: row.variables }),
    rowIdRule: (rowId, workspaceId) => rowId === workspaceId,
};
const EMPTY_BOARD = { nodes: [], edges: [], stopOnFailure: true, failOnHttpError: true };
/**
 * F3-02: one row per chain board, whole-board last-write-wins (an overwrite
 * lands in conflict_log through the generic path). The payload schema caps
 * the board at 512 KB / 300 nodes; viewport is never part of it. At most
 * 200 live boards per workspace (a push that would add the 201st is a 400).
 */
exports.chainBoardDescriptor = {
    table: 'chain_board',
    model: (tx) => tx.chainBoard,
    parse: shared_1.ChainBoardWire,
    toData: (d, existing) => ({
        name: d.name ?? existing?.name ?? 'Untitled chain',
        board: (d.board ?? existing?.board ?? EMPTY_BOARD),
        // UI-NAV-01: absent keeps the stored group (older clients never send it), null clears it.
        folder: d.folder === undefined ? (existing?.folder ?? null) : d.folder,
    }),
    toWire: (row) => ({ id: row.id, name: row.name, board: row.board, folder: row.folder ?? null }),
    planLimit: 'chainBoardsPerWorkspace',
    maxLivePerWorkspace: {
        max: shared_1.CHAIN_BOARDS_MAX_PER_WORKSPACE,
        message: (max) => `${shared_1.CHAIN_ERRORS.limit}: This workspace has the maximum of ${max} chains.`,
    },
};
exports.SERVER_SYNC_REGISTRY = [exports.globalsDescriptor, exports.chainBoardDescriptor];
function serverDescriptorFor(table) {
    return exports.SERVER_SYNC_REGISTRY.find((d) => d.table === table);
}
//# sourceMappingURL=registry.js.map