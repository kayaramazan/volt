"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// UI-NAV-01: the optional chain group ("folder") on the wire and in the server descriptor.
const vitest_1 = require("vitest");
const shared_1 = require("@volt/shared");
const registry_1 = require("./registry");
const change_log_1 = require("./change-log");
const ID = '11111111-1111-4111-8111-111111111111';
(0, vitest_1.describe)('chain folder schema', () => {
    (0, vitest_1.it)('absent, null and a name are valid; blank and too long are not', () => {
        (0, vitest_1.expect)(shared_1.ChainBoardWire.parse({ id: ID })).not.toHaveProperty('folder');
        (0, vitest_1.expect)(shared_1.ChainBoardWire.parse({ id: ID, folder: null }).folder).toBeNull();
        (0, vitest_1.expect)(shared_1.ChainBoardWire.parse({ id: ID, folder: '  Auth  ' }).folder).toBe('Auth');
        (0, vitest_1.expect)(shared_1.ChainBoardWire.safeParse({ id: ID, folder: '   ' }).success).toBe(false);
        (0, vitest_1.expect)(shared_1.ChainBoardWire.safeParse({ id: ID, folder: '' }).success).toBe(false);
        (0, vitest_1.expect)(shared_1.ChainFolder.safeParse('x'.repeat(shared_1.CHAIN_FOLDER_MAX)).success).toBe(true);
        (0, vitest_1.expect)(shared_1.ChainFolder.safeParse('x'.repeat(shared_1.CHAIN_FOLDER_MAX + 1)).success).toBe(false);
    });
    (0, vitest_1.it)('a summary may carry folder or omit it', () => {
        const base = { id: 'a', workspaceId: 'w', name: 'n', updatedAt: 1, nodeCount: 0, edgeCount: 0 };
        (0, vitest_1.expect)(shared_1.ChainSummarySchema.parse(base)).not.toHaveProperty('folder');
        (0, vitest_1.expect)(shared_1.ChainSummarySchema.parse({ ...base, folder: null }).folder).toBeNull();
        (0, vitest_1.expect)(shared_1.ChainSummarySchema.parse({ ...base, folder: 'G' }).folder).toBe('G');
    });
});
(0, vitest_1.describe)('server chain descriptor: folder', () => {
    const existing = { name: 'N', board: { nodes: [], edges: [] }, folder: 'Old' };
    (0, vitest_1.it)('absent keeps the stored folder, null clears, a value replaces', () => {
        (0, vitest_1.expect)(registry_1.chainBoardDescriptor.toData({ id: ID, name: 'x' }, existing).folder).toBe('Old');
        (0, vitest_1.expect)(registry_1.chainBoardDescriptor.toData({ id: ID, folder: null }, existing).folder).toBeNull();
        (0, vitest_1.expect)(registry_1.chainBoardDescriptor.toData({ id: ID, folder: 'New' }, existing).folder).toBe('New');
        (0, vitest_1.expect)(registry_1.chainBoardDescriptor.toData({ id: ID, name: 'x' }, undefined).folder).toBeNull();
    });
    (0, vitest_1.it)('pull carries it; history tracks it but a restore never moves the chain', () => {
        (0, vitest_1.expect)(registry_1.chainBoardDescriptor.toWire({ id: ID, name: 'N', board: {}, folder: 'G' })).toMatchObject({ folder: 'G' });
        (0, vitest_1.expect)(registry_1.chainBoardDescriptor.toWire({ id: ID, name: 'N', board: {} })).toMatchObject({ folder: null });
        (0, vitest_1.expect)(change_log_1.CONTENT_FIELDS.chain_board).toContain('folder');
        (0, vitest_1.expect)(change_log_1.POSITION_FIELDS.chain_board).toContain('folder');
    });
});
//# sourceMappingURL=chain-folder.test.js.map