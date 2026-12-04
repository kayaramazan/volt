import { describe, expect, it } from 'vitest';

import { isWaitEvent, linkState, waitStep, resolveItemLink, voltItemUrl, webItemUrl } from './share-link';

const WS = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';

describe('link building', () => {
  it('builds the volt:// and the HTTPS /l form with the ids in the fragment', () => {
    expect(voltItemUrl({ workspaceId: WS, type: 'r', id: ID })).toBe(`volt://item/${WS}/r/${ID}`);
    expect(webItemUrl('https://api.volt.dev/', { workspaceId: WS, type: 'f', id: ID })).toBe(`https://api.volt.dev/l#item/${WS}/f/${ID}`);
  });
  it('refuses ids that are not UUIDs and bases that are not http(s)', () => {
    expect(voltItemUrl({ workspaceId: 'x', type: 'r', id: ID })).toBeNull();
    expect(voltItemUrl({ workspaceId: WS, type: 'x' as never, id: ID })).toBeNull();
    expect(webItemUrl('javascript:alert(1)', { workspaceId: WS, type: 'r', id: ID })).toBeNull();
  });
  it('the link carries no token, query or credentials', () => {
    const u = webItemUrl('http://localhost:4000', { workspaceId: WS, type: 'r', id: ID })!;
    expect(u).not.toMatch(/\?|token|@/);
  });
});

describe('linkState', () => {
  it('hidden signed out, disabled for local-only or never-synced rows, ready otherwise', () => {
    expect(linkState({ signedIn: false, localOnly: false, remoteRevision: '5' })).toBe('hidden');
    expect(linkState({ signedIn: true, localOnly: true, remoteRevision: '5' })).toBe('disabled');
    expect(linkState({ signedIn: true, localOnly: false, remoteRevision: '0' })).toBe('disabled');
    expect(linkState({ signedIn: true, localOnly: false, remoteRevision: undefined })).toBe('disabled');
    expect(linkState({ signedIn: true, localOnly: false, remoteRevision: '12' })).toBe('ready');
  });
});

describe('resolveItemLink', () => {
  const ref = { workspaceId: WS, type: 'r' as const, id: ID };
  const live = { id: ID, workspaceId: WS };
  it('opens a live request or folder of the named workspace', () => {
    expect(resolveItemLink(ref, { workspaceKnown: true, request: live, folder: null })).toBe('open-request');
    expect(resolveItemLink({ ...ref, type: 'f' }, { workspaceKnown: true, request: null, folder: live })).toBe('open-folder');
  });
  it('is "not available" for no access, deleted, unsynced or mismatched rows', () => {
    expect(resolveItemLink(ref, { workspaceKnown: false, request: live, folder: null })).toBe('not-available');
    expect(resolveItemLink(ref, { workspaceKnown: true, request: null, folder: null })).toBe('not-available');
    expect(resolveItemLink(ref, { workspaceKnown: true, request: { ...live, deletedAt: 5 }, folder: null })).toBe('not-available');
    expect(resolveItemLink(ref, { workspaceKnown: true, request: { ...live, workspaceId: 'other' }, folder: null })).toBe('not-available');
    expect(resolveItemLink({ ...ref, type: 'f' }, { workspaceKnown: true, request: live, folder: null })).toBe('not-available');
  });
});

describe('waiting for the first pull ("Syncing…")', () => {
  const ref = { workspaceId: WS, type: 'r' as const, id: ID };
  it('only a pull of that workspace, the list refresh or a failing sync can settle it', () => {
    expect(isWaitEvent({ type: 'data:changed', workspaceId: WS, table: 'request' }, ref)).toBe(true);
    expect(isWaitEvent({ type: 'data:changed', workspaceId: WS, table: 'collection' }, ref)).toBe(true);
    expect(isWaitEvent({ type: 'data:changed', table: 'workspace' }, ref)).toBe(true);
    expect(isWaitEvent({ type: 'data:changed', workspaceId: 'other', table: 'request' }, ref)).toBe(false);
    expect(isWaitEvent({ type: 'data:changed', workspaceId: WS, table: 'environment' }, ref)).toBe(false);
    expect(isWaitEvent({ type: 'sync:stateChanged', state: 'offline' }, ref)).toBe(true);
    expect(isWaitEvent({ type: 'sync:stateChanged', state: 'synced' }, ref)).toBe(false);
  });
  it('opens as soon as the item exists; a list refresh alone keeps waiting; a finished pull or failure gives up', () => {
    expect(waitStep({ type: 'data:changed', workspaceId: WS, table: 'request' }, true)).toBe('open');
    expect(waitStep({ type: 'data:changed', table: 'workspace' }, false)).toBe('keep');
    expect(waitStep({ type: 'data:changed', workspaceId: WS, table: 'request' }, false)).toBe('fail');
    expect(waitStep({ type: 'sync:stateChanged', state: 'error' }, false)).toBe('fail');
  });
});
