import { describe, expect, it } from 'vitest';

import { ForkInput } from './input';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('ForkInput', () => {
  it('accepts every fixed op with valid ids', () => {
    expect(ForkInput.safeParse({ op: 'create', sourceWorkspaceId: A, collectionId: B, targetWorkspaceId: C, forkId: A }).success).toBe(true);
    expect(ForkInput.safeParse({ op: 'status', key: 'k', forkId: A }).success).toBe(true);
    expect(ForkInput.safeParse({ op: 'preview', key: 'k', forkId: A, sourceWorkspaceId: B, forkWorkspaceId: C, direction: 'toSource' }).success).toBe(true);
    expect(ForkInput.safeParse({ op: 'diff', key: 'k', forkId: A, rowId: B }).success).toBe(true);
    expect(ForkInput.safeParse({ op: 'abort', key: 'k' }).success).toBe(true);
    expect(
      ForkInput.safeParse({
        op: 'merge',
        forkId: A,
        sourceWorkspaceId: B,
        forkWorkspaceId: C,
        direction: 'fromSource',
        sourceRevision: '12',
        forkRevision: '0',
        resolutions: [{ rowId: A, group: 'headers', pick: 'fork' }, { rowId: B, group: '_row', pick: 'source' }],
      }).success,
    ).toBe(true);
  });

  it('rejects unknown ops, non-uuid ids and path-shaped values', () => {
    expect(ForkInput.safeParse({ op: 'delete', forkId: A }).success).toBe(false);
    expect(ForkInput.safeParse({ op: 'status', key: 'k', forkId: '../x' }).success).toBe(false);
    expect(ForkInput.safeParse({ op: 'diff', key: 'k', forkId: A, rowId: `${B}?x=1` }).success).toBe(false);
    expect(ForkInput.safeParse({ op: 'create', sourceWorkspaceId: A, collectionId: B, targetWorkspaceId: C }).success).toBe(false);
    expect(ForkInput.safeParse({ op: 'create', sourceWorkspaceId: A, collectionId: B, targetWorkspaceId: C, forkId: 'x' }).success).toBe(false);
    expect(ForkInput.safeParse({}).success).toBe(false);
  });

  it('rejects bad directions, revisions, picks and groups', () => {
    const base = { op: 'merge', forkId: A, sourceWorkspaceId: B, forkWorkspaceId: C, direction: 'toSource', sourceRevision: '1', forkRevision: '1', resolutions: [] };
    expect(ForkInput.safeParse(base).success).toBe(true);
    expect(ForkInput.safeParse({ ...base, direction: 'sideways' }).success).toBe(false);
    expect(ForkInput.safeParse({ ...base, sourceRevision: '-1' }).success).toBe(false);
    expect(ForkInput.safeParse({ ...base, forkRevision: '1e3' }).success).toBe(false);
    expect(ForkInput.safeParse({ ...base, resolutions: [{ rowId: A, group: 'headers', pick: 'both' }] }).success).toBe(false);
    expect(ForkInput.safeParse({ ...base, resolutions: [{ rowId: A, group: '../x', pick: 'fork' }] }).success).toBe(false);
    expect(ForkInput.safeParse({ ...base, resolutions: [{ rowId: 'x', group: 'name', pick: 'fork' }] }).success).toBe(false);
  });

  it('scopeCollectionId is an optional uuid', () => {
    const base = { op: 'preview', key: 'k', forkId: A, sourceWorkspaceId: B, forkWorkspaceId: C, direction: 'toSource' };
    expect(ForkInput.safeParse({ ...base, scopeCollectionId: A }).success).toBe(true);
    expect(ForkInput.safeParse({ ...base, scopeCollectionId: 'x' }).success).toBe(false);
    expect(ForkInput.safeParse({ op: 'diff', key: 'k', forkId: A, rowId: B, scopeCollectionId: 'x' }).success).toBe(false);
  });

  it('bounds the resolutions list', () => {
    const many = Array.from({ length: 5001 }, () => ({ rowId: A, group: 'name', pick: 'fork' as const }));
    expect(ForkInput.safeParse({ op: 'merge', forkId: A, sourceWorkspaceId: B, forkWorkspaceId: C, direction: 'toSource', sourceRevision: '1', forkRevision: '1', resolutions: many }).success).toBe(false);
  });
});
