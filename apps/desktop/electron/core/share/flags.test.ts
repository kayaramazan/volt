import { beforeEach, describe, expect, it } from 'vitest';

import { replaceShareFlags, resetShareFlags, shareFlagsNow } from './flags';

beforeEach(() => resetShareFlags());

describe('share flags', () => {
  it('stores flags of workspaces that send them, ignores old-backend entries', () => {
    const next = replaceShareFlags([
      { id: 'a', share: { publish: true, folderAcl: false, forks: false } },
      { id: 'b' },
      { id: 'c', share: null },
    ]);
    expect(next).toEqual({ a: { publish: true, folderAcl: false, forks: false } });
    expect(shareFlagsNow()).toEqual(next);
  });
  it('returns null when nothing changed (no broadcast)', () => {
    const list = [{ id: 'a', share: { publish: true, folderAcl: true, forks: false } }];
    expect(replaceShareFlags(list)).not.toBeNull();
    expect(replaceShareFlags(list)).toBeNull();
    expect(replaceShareFlags([{ id: 'a', share: { publish: true, folderAcl: false, forks: false } }])).not.toBeNull();
  });
  it('coerces missing booleans to false and resets on sign-out', () => {
    expect(replaceShareFlags([{ id: 'a', share: { publish: true } }])).toEqual({ a: { publish: true, folderAcl: false, forks: false } });
    expect(resetShareFlags()).toBe(true);
    expect(shareFlagsNow()).toEqual({});
    expect(resetShareFlags()).toBe(false);
  });
});
