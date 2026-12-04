// Active selection state — which workspace, request, and tab are open.
// Persisted to localStorage so the app restores last context on restart.

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { chainIdOfTab, chainTabKey, isChainTab, MAX_CHAIN_TABS } from '@/lib/tabs';

/** Same key as ACTIVE_CHAIN_KEY in stores/chain.ts (a test pins that). */
export const LEGACY_ACTIVE_CHAIN_KEY = 'volt:chain-active';
const SELECTION_VERSION = 3;

interface SelectionState {
  workspaceId: string | null;
  /** Active request. Always null while a chain tab is active. */
  requestId: string | null;
  /**
   * Open tabs in strip order: a request id, or `chain:<id>` for a chain board
   * (see lib/tabs). Request and chain tabs share this one list.
   */
  openTabs: string[];
  /** Active chain board. Always null while a request tab is active. */
  activeChainId: string | null;
  /**
   * Example to focus inside the active request. Set when the user clicks an
   * example row in the sidebar (or clicks one in the Examples panel). Cleared
   * when switching to a different request or closing the owning tab.
   */
  selectedExampleId: string | null;
  /** Whether the right (response) panel is visible */
  responsePanelOpen: boolean;
  /** Where the response sits relative to the request editor. */
  responseLayout: ResponseLayout;
  /** Whether the left (sidebar) panel is visible */
  sidebarOpen: boolean;
  /** Which sidebar pane is showing (persisted so it survives workspace switches). */
  sidebarTab: SidebarTab;

  setWorkspaceId: (id: string | null) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  /** Move the tab at `from` to index `to` (drag-and-drop reorder). */
  reorderTab: (from: number, to: number) => void;
  /**
   * Drop any open REQUEST tab whose request no longer exists (deleted locally,
   * via sync, or the collection it lived in was removed). Chain tabs are left
   * alone (see pruneChainTabs). Keeps the active tab valid.
   */
  pruneTabs: (existingIds: Set<string>) => void;
  /** Drop any open CHAIN tab whose chain no longer exists. Request tabs are left alone. */
  pruneChainTabs: (existingChainIds: Set<string>) => void;
  selectRequest: (id: string | null) => void;
  /** Open (or activate) a chain as a tab. Past MAX_CHAIN_TABS the oldest other chain tab closes. */
  openChainTab: (chainId: string) => void;
  /** Select a request and focus a specific example inside it. */
  selectExample: (requestId: string, exampleId: string) => void;
  /** Just update the focused example for the current request. */
  setSelectedExampleId: (id: string | null) => void;
  /** Close a tab by its key (a request id or `chain:<id>`). */
  closeTab: (key: string) => void;
  closeAllTabs: () => void;
  toggleResponsePanel: () => void;
  setResponsePanelOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setResponseLayout: (layout: ResponseLayout) => void;
}

export type ResponseLayout = 'bottom' | 'right';

export type SidebarTab = 'collections' | 'chains' | 'history';

/** Key of the active tab, whichever kind it is. */
export function activeTabKey(s: Pick<SelectionState, 'requestId' | 'activeChainId'>): string | null {
  return s.activeChainId ? chainTabKey(s.activeChainId) : s.requestId;
}

/** Selection fields that make `key` the active tab (null = none). */
function activation(key: string | null): Pick<SelectionState, 'requestId' | 'activeChainId'> {
  if (key === null) return { requestId: null, activeChainId: null };
  const chainId = chainIdOfTab(key);
  return chainId ? { requestId: null, activeChainId: chainId } : { requestId: key, activeChainId: null };
}

/**
 * Bring persisted state (any older version) to the current shape. An old
 * `mainView: 'chain'` becomes an open, active chain tab (the chain that was
 * showing, from the device-local active-chain map) or falls back to requests.
 */
export function migrateSelection(
  persisted: unknown,
  readActiveChains: () => Record<string, string> = readLegacyActiveChains,
): Partial<SelectionState> {
  const raw = (persisted && typeof persisted === 'object' ? persisted : {}) as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
  const tabs = Array.isArray(raw.openTabs)
    ? [...new Set(raw.openTabs.filter((t): t is string => typeof t === 'string' && !!t))]
    : [];
  let requestId = str(raw.requestId);
  let activeChainId = str(raw.activeChainId);
  const workspaceId = str(raw.workspaceId);

  if (raw.mainView === 'chain' && !activeChainId && workspaceId) {
    activeChainId = str(readActiveChains()[workspaceId]);
  }
  if (activeChainId) {
    requestId = null;
    if (!tabs.includes(chainTabKey(activeChainId))) tabs.push(chainTabKey(activeChainId));
  }
  // Never keep more chain tabs than boards we can cache.
  while (tabs.filter(isChainTab).length > MAX_CHAIN_TABS) {
    const drop = tabs.find((t) => isChainTab(t) && t !== (activeChainId ? chainTabKey(activeChainId) : null));
    if (!drop) break;
    tabs.splice(tabs.indexOf(drop), 1);
  }
  if (requestId && !tabs.includes(requestId)) tabs.push(requestId);

  const { mainView: _legacy, ...rest } = raw;
  void _legacy;
  const tab = raw.sidebarTab;
  return {
    ...(rest as Partial<SelectionState>),
    openTabs: tabs,
    requestId,
    activeChainId,
    responseLayout: raw.responseLayout === 'right' ? 'right' : 'bottom',
    sidebarTab: tab === 'chains' || tab === 'history' ? tab : 'collections',
  };
}

function readLegacyActiveChains(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(LEGACY_ACTIVE_CHAIN_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export const useSelection = create<SelectionState>()(
  persist(
    (set, get) => ({
      workspaceId: null,
      requestId: null,
      openTabs: [],
      activeChainId: null,
      selectedExampleId: null,
      responsePanelOpen: true,
      sidebarOpen: true,
      responseLayout: 'bottom',
      sidebarTab: 'collections',

      setWorkspaceId: (id) => {
        // No-op when already selected — otherwise we'd close every tab for
        // nothing (e.g. global search picking a request in the current workspace).
        if (get().workspaceId === id) return;
        // Changing workspace closes all open tabs (requests and chains) from the previous one
        set({ workspaceId: id, requestId: null, activeChainId: null, openTabs: [], selectedExampleId: null });
      },
      setSidebarTab: (tab) => set({ sidebarTab: tab }),
      reorderTab: (from, to) => {
        const tabs = [...get().openTabs];
        if (from === to || from < 0 || to < 0 || from >= tabs.length || to >= tabs.length) return;
        const [moved] = tabs.splice(from, 1);
        tabs.splice(to, 0, moved!);
        set({ openTabs: tabs });
      },
      pruneTabs: (existingIds) => {
        const { openTabs, requestId, selectedExampleId } = get();
        const tabs = openTabs.filter((t) => isChainTab(t) || existingIds.has(t));
        if (tabs.length === openTabs.length) return;
        const activeGone = requestId !== null && !existingIds.has(requestId);
        set({
          openTabs: tabs,
          ...(activeGone ? activation(tabs[tabs.length - 1] ?? null) : {}),
          selectedExampleId: activeGone ? null : selectedExampleId,
        });
      },
      pruneChainTabs: (existingChainIds) => {
        const { openTabs, activeChainId } = get();
        const tabs = openTabs.filter((t) => {
          const id = chainIdOfTab(t);
          return id === null || existingChainIds.has(id);
        });
        if (tabs.length === openTabs.length) return;
        const activeGone = activeChainId !== null && !existingChainIds.has(activeChainId);
        set({ openTabs: tabs, ...(activeGone ? { ...activation(tabs[tabs.length - 1] ?? null), selectedExampleId: null } : {}) });
      },
      selectRequest: (id) => {
        if (!id) {
          set({ requestId: null, selectedExampleId: null });
          return;
        }
        const { requestId: current, openTabs: tabs } = get();
        // Opening a request leaves the chain board (its tab stays open).
        const next: Partial<SelectionState> = { requestId: id, activeChainId: null };
        if (!tabs.includes(id)) next.openTabs = [...tabs, id];
        // Switching to a different request resets the focused example.
        if (current !== id) next.selectedExampleId = null;
        set(next as SelectionState);
      },
      openChainTab: (chainId) => {
        const key = chainTabKey(chainId);
        let tabs = get().openTabs;
        if (!tabs.includes(key)) {
          tabs = [...tabs, key];
          const chainTabs = tabs.filter(isChainTab);
          if (chainTabs.length > MAX_CHAIN_TABS) {
            // Oldest (leftmost) chain tab other than the one being opened.
            const evict = chainTabs.find((t) => t !== key)!;
            tabs = tabs.filter((t) => t !== evict);
          }
        }
        set({ openTabs: tabs, requestId: null, activeChainId: chainId, selectedExampleId: null });
      },
      selectExample: (requestId, exampleId) => {
        const tabs = get().openTabs;
        const next: Partial<SelectionState> = {
          requestId,
          activeChainId: null,
          selectedExampleId: exampleId,
        };
        if (!tabs.includes(requestId)) next.openTabs = [...tabs, requestId];
        set(next as SelectionState);
      },
      setSelectedExampleId: (id) => set({ selectedExampleId: id }),
      closeTab: (key) => {
        const { openTabs } = get();
        const index = openTabs.indexOf(key);
        const tabs = openTabs.filter((t) => t !== key);
        const wasActive = activeTabKey(get()) === key;
        if (!wasActive) {
          if (index >= 0) set({ openTabs: tabs });
          return;
        }
        // The neighbour to the right takes over, else the one to the left.
        const neighbour = tabs[index] ?? tabs[index - 1] ?? tabs[tabs.length - 1] ?? null;
        set({
          openTabs: tabs,
          ...activation(neighbour),
          // Clear the focused example whenever the owning tab disappears.
          selectedExampleId: null,
        });
      },
      closeAllTabs: () => set({ openTabs: [], requestId: null, activeChainId: null, selectedExampleId: null }),
      toggleResponsePanel: () => set((s) => ({ responsePanelOpen: !s.responsePanelOpen })),
      setResponsePanelOpen: (open) => set({ responsePanelOpen: open }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setResponseLayout: (layout) => set({ responseLayout: layout }),
    }),
    {
      name: 'volt:selection',
      version: SELECTION_VERSION,
      // Only persist a subset — derived state lives in TanStack Query
      partialize: (state) => ({
        workspaceId: state.workspaceId,
        requestId: state.requestId,
        openTabs: state.openTabs,
        activeChainId: state.activeChainId,
        selectedExampleId: state.selectedExampleId,
        responsePanelOpen: state.responsePanelOpen,
        sidebarOpen: state.sidebarOpen,
        sidebarTab: state.sidebarTab,
        responseLayout: state.responseLayout,
      }),
      migrate: (persisted) => migrateSelection(persisted) as SelectionState,
    },
  ),
);
