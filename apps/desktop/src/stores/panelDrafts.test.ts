import { beforeEach, describe, expect, it } from 'vitest';

import { isPanelDirty, isSourceDirty, stashPanelDraft, takePanelDraft, usePanelDrafts } from './panelDrafts';

beforeEach(() => usePanelDrafts.getState().forget());

describe('panelDrafts', () => {
  it('tracks dirty per tab and source', () => {
    const s = () => usePanelDrafts.getState();
    s().setDirty('t1', 'env', true);
    s().setDirty('t1', 'globals', true);
    expect(isPanelDirty(s(), 't1')).toBe(true);
    expect(isPanelDirty(s(), 't2')).toBe(false);
    s().setDirty('t1', 'env', false);
    expect(isPanelDirty(s(), 't1')).toBe(true);
    expect(isSourceDirty('t1', 'env')).toBe(false);
    s().forget('t1');
    expect(isPanelDirty(s(), 't1')).toBe(false);
  });

  it('stashes once: take returns the value and removes it; forget clears it', () => {
    stashPanelDraft('t1', 'env', { a: 1 });
    expect(takePanelDraft('t1', 'env')).toEqual({ a: 1 });
    expect(takePanelDraft('t1', 'env')).toBeUndefined();
    stashPanelDraft('t1', 'env', 1);
    usePanelDrafts.getState().forget('t1');
    expect(takePanelDraft('t1', 'env')).toBeUndefined();
  });
});
