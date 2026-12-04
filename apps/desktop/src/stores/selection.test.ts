import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ACTIVE_CHAIN_KEY, MAX_OPEN_BOARDS } from './chain';
import { LEGACY_ACTIVE_CHAIN_KEY, activeTabKey, migrateSelection, useSelection } from './selection';
import { MAX_CHAIN_TABS, chainIdOfTab, chainTabKey, isChainTab } from '@/lib/tabs';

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
    openTabs: [],
    selectedExampleId: null,
  });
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
