// UI-NAV-01: the optional chain group ("folder") on the wire and in the server descriptor.
import { describe, expect, it } from 'vitest';
import { CHAIN_FOLDER_MAX, ChainBoardWire, ChainFolder, ChainSummarySchema } from '@volt/shared';

import { chainBoardDescriptor } from './registry';
import { CONTENT_FIELDS, POSITION_FIELDS } from './change-log';

const ID = '11111111-1111-4111-8111-111111111111';

describe('chain folder schema', () => {
  it('absent, null and a name are valid; blank and too long are not', () => {
    expect(ChainBoardWire.parse({ id: ID })).not.toHaveProperty('folder');
    expect(ChainBoardWire.parse({ id: ID, folder: null }).folder).toBeNull();
    expect(ChainBoardWire.parse({ id: ID, folder: '  Auth  ' }).folder).toBe('Auth');
    expect(ChainBoardWire.safeParse({ id: ID, folder: '   ' }).success).toBe(false);
    expect(ChainBoardWire.safeParse({ id: ID, folder: '' }).success).toBe(false);
    expect(ChainFolder.safeParse('x'.repeat(CHAIN_FOLDER_MAX)).success).toBe(true);
    expect(ChainFolder.safeParse('x'.repeat(CHAIN_FOLDER_MAX + 1)).success).toBe(false);
  });

  it('a summary may carry folder or omit it', () => {
    const base = { id: 'a', workspaceId: 'w', name: 'n', updatedAt: 1, nodeCount: 0, edgeCount: 0 };
    expect(ChainSummarySchema.parse(base)).not.toHaveProperty('folder');
    expect(ChainSummarySchema.parse({ ...base, folder: null }).folder).toBeNull();
    expect(ChainSummarySchema.parse({ ...base, folder: 'G' }).folder).toBe('G');
  });
});

describe('server chain descriptor: folder', () => {
  const existing = { name: 'N', board: { nodes: [], edges: [] }, folder: 'Old' } as never;
  it('absent keeps the stored folder, null clears, a value replaces', () => {
    expect(chainBoardDescriptor.toData({ id: ID, name: 'x' }, existing).folder).toBe('Old');
    expect(chainBoardDescriptor.toData({ id: ID, folder: null }, existing).folder).toBeNull();
    expect(chainBoardDescriptor.toData({ id: ID, folder: 'New' }, existing).folder).toBe('New');
    expect(chainBoardDescriptor.toData({ id: ID, name: 'x' }, undefined).folder).toBeNull();
  });
  it('pull carries it; history tracks it but a restore never moves the chain', () => {
    expect(chainBoardDescriptor.toWire({ id: ID, name: 'N', board: {}, folder: 'G' } as never)).toMatchObject({ folder: 'G' });
    expect(chainBoardDescriptor.toWire({ id: ID, name: 'N', board: {} } as never)).toMatchObject({ folder: null });
    expect(CONTENT_FIELDS.chain_board).toContain('folder');
    expect(POSITION_FIELDS.chain_board).toContain('folder');
  });
});
