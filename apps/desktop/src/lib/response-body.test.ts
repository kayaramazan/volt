import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  peekDisplayBodyId,
  releaseAllResponseBodies,
  stashDisplayBody,
  takeDisplayBody,
} from './response-body';
import { useDrafts } from '@/stores/drafts';

const release = vi.fn(async () => ({ ok: true }));

beforeEach(() => {
  (globalThis as { volt?: unknown }).volt = { 'response:release': release };
  release.mockClear();
});
afterEach(() => {
  delete (globalThis as { volt?: unknown }).volt;
});

const text = (t: string) => ({ kind: 'text' as const, text: t, large: false });

describe('display body slot (MAX_CACHED_TABS = 1)', () => {
  it('holds one payload and hands it out once, to the matching response only', () => {
    stashDisplayBody('r1', text('a'));
    stashDisplayBody('r2', text('b')); // replaces r1
    expect(takeDisplayBody('r1')).toBeNull();
    expect(takeDisplayBody('r2')).toEqual(text('b'));
    expect(takeDisplayBody('r2')).toBeNull();
    expect(peekDisplayBodyId()).toBeNull();
  });

  it('releaseAll clears the slot and main', () => {
    stashDisplayBody('r1', text('a'));
    releaseAllResponseBodies();
    expect(peekDisplayBodyId()).toBeNull();
    expect(release).toHaveBeenCalledWith({ all: true });
  });
});

describe('drafts lastResponses', () => {
  it('does not copy the Map per response and releases the replaced body', () => {
    useDrafts.getState().clearAll();
    release.mockClear();
    const map = useDrafts.getState().lastResponses;
    const v0 = useDrafts.getState().responsesVersion;
    useDrafts.getState().setLastResponse('req', { ok: true, responseId: 'r1' });
    useDrafts.getState().setLastResponse('req', { ok: true, responseId: 'r2' });
    expect(useDrafts.getState().lastResponses).toBe(map);
    expect(useDrafts.getState().responsesVersion).toBe(v0 + 2);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith({ responseId: 'r1' });
  });

  it('releases the body when the tab is forgotten', () => {
    useDrafts.getState().setLastResponse('req2', { ok: true, responseId: 'r9' });
    stashDisplayBody('r9', text('x'));
    release.mockClear();
    useDrafts.getState().forgetRequest('req2');
    expect(useDrafts.getState().lastResponses.has('req2')).toBe(false);
    expect(release).toHaveBeenCalledWith({ responseId: 'r9' });
    expect(peekDisplayBodyId()).toBeNull();
  });
});
