import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ACTIVE_CHAIN_KEY, MAX_OPEN_BOARDS } from './chain';
import { LEGACY_ACTIVE_CHAIN_KEY, activeTabKey, migrateSelection, useSelection } from './selection';
import { usePanelDrafts } from './panelDrafts';
import {
  ENVIRONMENTS_TAB_KEY,
  GLOBALS_TARGET,
  isPanelTab,
  isRequestTab,
  folderIdOfTab,
  folderTabKey,
  normalizeTabKey,
  parseTab,
  MAX_CHAIN_TABS, chainIdOfTab, chainTabKey, isChainTab,
} from '@/lib/tabs';

// Only the constants of the chain store are needed; keep its imports inert.
vi.mock('@/lib/volt-api', () => ({ voltApi: {}, onVoltEvent: () => () => {} }));
vi.mock('@/lib/chain/legacy-import', () => ({ whenLegacyImportSettled: async () => {} }));
vi.mock('@/stores/toasts', () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }));

const sel = () => useSelection.getState();

beforeEach(() => {
  useSelection.setState({
    workspaceId: 'w1',
    requestId: null,
    activeChainId: null,
    activePanelKey: null,
    envTarget: null,
    openTabs: [],
    selectedExampleId: null,
  });
  usePanelDrafts.getState().forget();
});

describe('tab keys', () => {
  it('round-trips chain ids and keeps the constants in step with the chain store', () => {
    expect(chainTabKey('abc')).toBe('chain:abc');
    expect(isChainTab('chain:abc')).toBe(true);
    expect(isChainTab('abc')).toBe(false);
    expect(chainIdOfTab('chain:abc')).toBe('abc');
    expect(chainIdOfTab('abc')).toBeNull();
    expect(MAX_CHAIN_TABS).toBe(MAX_OPEN_BOARDS);
    expect(LEGACY_ACTIVE_CHAIN_KEY).toBe(ACTIVE_CHAIN_KEY);
  });
});

describe('mixed tabs', () => {
  it('opening a request or a chain never hides the other tabs', () => {
    sel().selectRequest('r1');
    sel().openChainTab('c1');
    expect(sel().openTabs).toEqual(['r1', 'chain:c1']);
    expect(sel().activeChainId).toBe('c1');
    expect(sel().requestId).toBeNull();
    sel().selectRequest('r1');
    expect(sel().openTabs).toEqual(['r1', 'chain:c1']);
    expect(sel().requestId).toBe('r1');
    expect(sel().activeChainId).toBeNull();
    expect(activeTabKey(sel())).toBe('r1');
  });

  it('re-opening an open chain only activates it', () => {
    sel().openChainTab('c1');
    sel().selectRequest('r1');
    sel().openChainTab('c1');
    expect(sel().openTabs).toEqual(['chain:c1', 'r1']);
    expect(activeTabKey(sel())).toBe('chain:c1');
  });

  it('closing the active tab activates the right neighbour, else the left, of either kind', () => {
    sel().selectRequest('r1');
    sel().openChainTab('c1');
    sel().selectRequest('r2');
    sel().openChainTab('c1'); // order: r1, c1, r2 ; active c1
    sel().closeTab('chain:c1');
    expect(sel().openTabs).toEqual(['r1', 'r2']);
    expect(activeTabKey(sel())).toBe('r2');
    sel().openChainTab('c2'); // r1, r2, c2
    sel().closeTab('chain:c2'); // last: left neighbour
    expect(activeTabKey(sel())).toBe('r2');
    sel().closeTab('r2');
    sel().closeTab('r1');
    expect(activeTabKey(sel())).toBeNull();
  });

  it('closing a background tab keeps the active one', () => {
    sel().selectRequest('r1');
    sel().openChainTab('c1');
    sel().closeTab('r1');
    expect(activeTabKey(sel())).toBe('chain:c1');
  });

  it('reorders across kinds', () => {
    sel().selectRequest('r1');
    sel().openChainTab('c1');
    sel().selectRequest('r2');
    sel().reorderTab(2, 0);
    expect(sel().openTabs).toEqual(['r2', 'r1', 'chain:c1']);
    sel().reorderTab(0, 9);
    expect(sel().openTabs).toEqual(['r2', 'r1', 'chain:c1']);
  });

  it('pruneTabs keeps chain tabs; pruneChainTabs keeps request tabs', () => {
    sel().selectRequest('r1');
    sel().selectRequest('r2');
    sel().openChainTab('c1');
    sel().openChainTab('c2');
    sel().pruneTabs(new Set(['r1']));
    expect(sel().openTabs).toEqual(['r1', 'chain:c1', 'chain:c2']);
    expect(activeTabKey(sel())).toBe('chain:c2');
    sel().pruneChainTabs(new Set(['c1']));
    expect(sel().openTabs).toEqual(['r1', 'chain:c1']);
    expect(activeTabKey(sel())).toBe('chain:c1');
  });

  it('pruning the active request falls back to the last remaining tab, even a chain', () => {
    sel().openChainTab('c1');
    sel().selectRequest('r1');
    sel().pruneTabs(new Set());
    expect(sel().openTabs).toEqual(['chain:c1']);
    expect(activeTabKey(sel())).toBe('chain:c1');
  });

  it('switching workspace closes every tab', () => {
    sel().selectRequest('r1');
    sel().openChainTab('c1');
    sel().setWorkspaceId('w2');
    expect(sel().openTabs).toEqual([]);
    expect(sel().activeChainId).toBeNull();
    expect(sel().requestId).toBeNull();
  });

  it('caps chain tabs at MAX_OPEN_BOARDS by closing the oldest other chain tab', () => {
    sel().selectRequest('r1');
    for (let i = 0; i < MAX_OPEN_BOARDS; i++) sel().openChainTab(`c${i}`);
    expect(sel().openTabs.filter(isChainTab)).toHaveLength(MAX_OPEN_BOARDS);
    sel().openChainTab('extra');
    const chains = sel().openTabs.filter(isChainTab);
    expect(chains).toHaveLength(MAX_OPEN_BOARDS);
    expect(chains).not.toContain('chain:c0');
    expect(chains).toContain('chain:extra');
    expect(sel().openTabs).toContain('r1');
    expect(sel().activeChainId).toBe('extra');
  });
});

describe('migrateSelection', () => {
  const chains = () => ({ w1: 'c9' });

  it('turns an old mainView "chain" into an active chain tab', () => {
    const out = migrateSelection(
      { workspaceId: 'w1', requestId: 'r1', openTabs: ['r1'], mainView: 'chain', sidebarTab: 'history' },
      chains,
    );
    expect(out.openTabs).toEqual(['r1', 'chain:c9']);
    expect(out.activeChainId).toBe('c9');
    expect(out.requestId).toBeNull();
    expect(out.sidebarTab).toBe('history');
    expect('mainView' in out).toBe(false);
  });

  it('falls back to requests when no chain was active', () => {
    const out = migrateSelection(
      { workspaceId: 'w2', requestId: 'r1', openTabs: ['r1'], mainView: 'chain' },
      chains,
    );
    expect(out.activeChainId).toBeNull();
    expect(out.requestId).toBe('r1');
    expect(out.openTabs).toEqual(['r1']);
  });

  it('leaves a requests view alone and survives junk', () => {
    const out = migrateSelection({ workspaceId: 'w1', requestId: 'r1', openTabs: ['r1', 5, 'r1'], mainView: 'requests' }, chains);
    expect(out.openTabs).toEqual(['r1']);
    expect(out.activeChainId).toBeNull();
    expect(migrateSelection(null, chains).openTabs).toEqual([]);
    expect(migrateSelection('x', chains).sidebarTab).toBe('collections');
  });

  it('defaults the response layout to bottom and keeps a valid right', () => {
    expect(migrateSelection({}, chains).responseLayout).toBe('bottom');
    expect(migrateSelection({ responseLayout: 'right' }, chains).responseLayout).toBe('right');
    expect(migrateSelection({ responseLayout: 'diagonal' }, chains).responseLayout).toBe('bottom');
  });

  it('setResponseLayout updates the store', () => {
    useSelection.getState().setResponseLayout('right');
    expect(useSelection.getState().responseLayout).toBe('right');
    useSelection.getState().setResponseLayout('bottom');
  });
});

describe('panel tab keys', () => {
  it('formats and parses all four kinds', () => {
    expect(parseTab('r1')).toEqual({ kind: 'request', id: 'r1' });
    expect(parseTab('chain:c1')).toEqual({ kind: 'chain', id: 'c1' });
    expect(parseTab(ENVIRONMENTS_TAB_KEY)).toEqual({ kind: 'environments' });
    expect(parseTab(folderTabKey('col1'))).toEqual({ kind: 'folder', id: 'col1' });
    expect(folderTabKey('col1')).toBe('folder:col1');
    expect(folderIdOfTab('folder:col1')).toBe('col1');
    expect(folderIdOfTab('r1')).toBeNull();
    expect(isPanelTab(ENVIRONMENTS_TAB_KEY)).toBe(true);
    expect(isPanelTab('folder:x')).toBe(true);
    expect(isPanelTab('chain:x')).toBe(false);
    expect(isRequestTab('r1')).toBe(true);
    expect(isRequestTab('folder:x')).toBe(false);
  });

  it('reads a legacy mocks tab key as that folder', () => {
    expect(parseTab('mocks:col1')).toEqual({ kind: 'folder', id: 'col1' });
    expect(isRequestTab('mocks:x')).toBe(false);
    expect(normalizeTabKey('mocks:col1')).toBe('folder:col1');
    expect(normalizeTabKey('r1')).toBe('r1');
  });
});

describe('panel tabs in the store', () => {
  it('opens, activates and de-duplicates the Environments and Folder tabs', () => {
    sel().selectRequest('r1');
    sel().openEnvironmentsTab();
    sel().openFolderTab('col1');
    sel().openEnvironmentsTab();
    expect(sel().openTabs).toEqual(['r1', ENVIRONMENTS_TAB_KEY, 'folder:col1']);
    expect(activeTabKey(sel())).toBe(ENVIRONMENTS_TAB_KEY);
    expect(sel().requestId).toBeNull();
    sel().selectRequest('r1');
    expect(sel().activePanelKey).toBeNull();
    expect(activeTabKey(sel())).toBe('r1');
    sel().openChainTab('c1');
    sel().openFolderTab('col1');
    expect(sel().activeChainId).toBeNull();
    expect(activeTabKey(sel())).toBe('folder:col1');
    sel().openChainTab('c1');
    expect(sel().activePanelKey).toBeNull();
  });

  it('routes the focus target and bumps the nonce on every open', () => {
    sel().openEnvironmentsTab({ environmentId: 'e1', focusKey: 'API_KEY' });
    const first = sel().envTarget!;
    expect(first).toMatchObject({ environmentId: 'e1', focusKey: 'API_KEY' });
    sel().openEnvironmentsTab({ environmentId: GLOBALS_TARGET });
    expect(sel().envTarget).toMatchObject({ environmentId: GLOBALS_TARGET, focusKey: null });
    expect(sel().envTarget!.nonce).toBeGreaterThan(first.nonce);
  });

  it('closing the active panel tab activates a neighbour and forgets its unsaved state', () => {
    sel().selectRequest('r1');
    sel().openEnvironmentsTab();
    usePanelDrafts.getState().setDirty(ENVIRONMENTS_TAB_KEY, 'env', true);
    sel().closeTab(ENVIRONMENTS_TAB_KEY);
    expect(sel().openTabs).toEqual(['r1']);
    expect(activeTabKey(sel())).toBe('r1');
    expect(sel().activePanelKey).toBeNull();
    expect(usePanelDrafts.getState().dirty).toEqual({});
  });

  it('folder tabs keep one section per folder; a request focus lands on the overview', () => {
    sel().openFolderTab('a', { section: 'mocks' });
    expect(sel().folderSections.a).toBe('mocks');
    sel().openFolderTab('a');
    expect(sel().folderSections.a).toBe('mocks');
    sel().setFolderSection('a', 'variables');
    expect(sel().folderSections.a).toBe('variables');
    sel().openFolderTab('b', { section: 'auth' });
    expect(sel().folderSections).toEqual({ a: 'variables', b: 'auth' });
    sel().openFolderTab('a', { section: 'auth', requestId: 'r9' });
    expect(sel().folderSections.a).toBe('overview');
    const first = sel().folderFocus!;
    expect(first).toMatchObject({ collectionId: 'a', requestId: 'r9' });
    sel().openFolderTab('a', { requestId: 'r9' });
    expect(sel().folderFocus!.nonce).toBeGreaterThan(first.nonce);
    expect(sel().openTabs.filter((t) => t === 'folder:a')).toHaveLength(1);
    sel().setWorkspaceId('w2');
    expect(sel().folderSections).toEqual({});
    expect(sel().folderFocus).toBeNull();
  });

  it('openFolderDocs opens the Documentation section on a document (the folder by default)', () => {
    sel().openFolderDocs('a', 'r7');
    expect(sel().openTabs).toEqual(['folder:a']);
    expect(activeTabKey(sel())).toBe('folder:a');
    expect(sel().folderSections.a).toBe('docs');
    expect(sel().folderDocTargets.a).toBe('r7');
    sel().openFolderDocs('a');
    expect(sel().folderDocTargets.a).toBe('a');
    expect(sel().openTabs).toEqual(['folder:a']);
    sel().setWorkspaceId('w2');
    expect(sel().folderDocTargets).toEqual({});
  });

  it('pruneFolderTabs closes tabs of removed collections only; other prunes leave panel tabs', () => {
    sel().selectRequest('r1');
    sel().openFolderTab('a');
    sel().openFolderTab('b');
    sel().openEnvironmentsTab();
    sel().pruneTabs(new Set(['r1']));
    sel().pruneChainTabs(new Set());
    expect(sel().openTabs).toEqual(['r1', 'folder:a', 'folder:b', ENVIRONMENTS_TAB_KEY]);
    sel().pruneFolderTabs(new Set(['a']));
    expect(sel().openTabs).toEqual(['r1', 'folder:a', ENVIRONMENTS_TAB_KEY]);
    expect(sel().activePanelKey).toBe(ENVIRONMENTS_TAB_KEY);
    sel().openFolderTab('a');
    sel().pruneFolderTabs(new Set());
    expect(sel().openTabs).toEqual(['r1', ENVIRONMENTS_TAB_KEY]);
    expect(activeTabKey(sel())).toBe(ENVIRONMENTS_TAB_KEY);
  });

  it('a workspace switch closes panel tabs and drops their drafts', () => {
    sel().openEnvironmentsTab();
    usePanelDrafts.getState().setDirty(ENVIRONMENTS_TAB_KEY, 'globals', true);
    sel().setWorkspaceId('w2');
    expect(sel().openTabs).toEqual([]);
    expect(sel().activePanelKey).toBeNull();
    expect(usePanelDrafts.getState().dirty).toEqual({});
  });

  it('migrates a v4 mocks tab to the folder tab', () => {
    const v4 = migrateSelection(
      { workspaceId: 'w1', requestId: null, openTabs: ['r1', 'mocks:a', 'folder:a', 'mocks:b'], activePanelKey: 'mocks:b' },
      () => ({}),
    );
    expect(v4.openTabs).toEqual(['r1', 'folder:a', 'folder:b']);
    expect(v4.activePanelKey).toBe('folder:b');
  });

  it('migrates a v3 state (no panel key) and a persisted active panel', () => {
    const v3 = migrateSelection({ workspaceId: 'w1', requestId: 'r1', openTabs: ['r1'], activeChainId: null }, () => ({}));
    expect(v3.activePanelKey).toBeNull();
    expect(v3.requestId).toBe('r1');
    const v4 = migrateSelection(
      { workspaceId: 'w1', requestId: 'r1', openTabs: ['r1'], activePanelKey: 'mocks:a' },
      () => ({}),
    );
    expect(v4.activePanelKey).toBe('folder:a');
    expect(v4.requestId).toBeNull();
    expect(v4.openTabs).toEqual(['r1', 'folder:a']);
    expect(migrateSelection({ activePanelKey: 'bogus' }, () => ({})).activePanelKey).toBeNull();
    expect(migrateSelection({ activePanelKey: 5 }, () => ({})).activePanelKey).toBeNull();
  });
});
