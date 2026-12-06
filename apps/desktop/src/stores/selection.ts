// Active selection state — which workspace, request, and tab are open.
// Persisted to localStorage so the app restores last context on restart.

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { usePanelDrafts } from '@/stores/panelDrafts';
import {
  ENVIRONMENTS_TAB_KEY,
  MAX_CHAIN_TABS,
  chainIdOfTab,
  chainTabKey,
  isChainTab,
  folderIdOfTab,
  folderTabKey,
  isPanelTab,
  isRequestTab,
  normalizeTabKey,
  parseTab,
  type FolderSection,
} from '@/lib/tabs';

/** Same key as ACTIVE_CHAIN_KEY in stores/chain.ts (a test pins that). */
export const LEGACY_ACTIVE_CHAIN_KEY = 'volt:chain-active';
const SELECTION_VERSION = 5;

interface SelectionState {
  workspaceId: string | null;
  /** Active request. Always null while a chain or panel tab is active. */
  requestId: string | null;
  /**
   * Open tabs in strip order: a request id, or `chain:<id>` for a chain board
   * (see lib/tabs). Request and chain tabs share this one list.
   */
  openTabs: string[];
  /** Active chain board. Always null while a request or panel tab is active. */
  activeChainId: string | null;
  /**
   * Active panel tab (`environments:all` or `folder:<collectionId>`), else null.
   * requestId and activeChainId are null while this is set.
   */
  activePanelKey: string | null;
  /** Where the Environments tab should land (not persisted); `nonce` makes repeats re-apply. */
  envTarget: EnvTarget | null;
  /** Section shown in each open folder tab (not persisted; defaults to overview). */
  folderSections: Record<string, FolderSection>;
  /** Request to scroll to in a folder's docs (not persisted); `nonce` makes repeats re-apply. */
  folderFocus: FolderFocus | null;
  /**
   * Document open in each folder tab's Documentation editor: the folder itself,
   * a sub-folder or a request id (not persisted; defaults to the folder).
   */
  folderDocTargets: Record<string, string>;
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
  /** Drop any open FOLDER tab whose collection no longer exists. */
  pruneFolderTabs: (existingCollectionIds: Set<string>) => void;
  /** Open (or activate) the Environments tab, optionally landing on an environment / Globals and a variable. */
  openEnvironmentsTab: (target?: { environmentId?: string | null; focusKey?: string | null }) => void;
  /**
   * Open (or activate) a folder's tab, optionally on a section, or on its docs
   * scrolled to one request.
   */
  openFolderTab: (collectionId: string, target?: { section?: FolderSection; requestId?: string | null }) => void;
  /** Switch the section shown in a folder tab. */
  setFolderSection: (collectionId: string, section: FolderSection) => void;
  /** Open a folder tab's Documentation editor on one document (folder, sub-folder or request id). */
  openFolderDocs: (collectionId: string, targetId?: string) => void;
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

export interface FolderFocus {
  collectionId: string;
  requestId: string;
  nonce: number;
}

export interface EnvTarget {
  /** Environment id, GLOBALS_TARGET, or null for "the first environment". */
  environmentId: string | null;
  /** Variable whose value cell gets focus. */
  focusKey: string | null;
  nonce: number;
}

export type SidebarTab = 'collections' | 'chains' | 'history';

/** Key of the active tab, whichever kind it is. */
export function activeTabKey(
  s: Pick<SelectionState, 'requestId' | 'activeChainId' | 'activePanelKey'>,
): string | null {
  if (s.activePanelKey) return s.activePanelKey;
  return s.activeChainId ? chainTabKey(s.activeChainId) : s.requestId;
}

type Activation = Pick<SelectionState, 'requestId' | 'activeChainId' | 'activePanelKey'>;

/** Selection fields that make `key` the active tab (null = none). */
function activation(key: string | null): Activation {
  if (key === null) return { requestId: null, activeChainId: null, activePanelKey: null };
  const tab = parseTab(key);
  switch (tab.kind) {
    case 'chain':
      return { requestId: null, activeChainId: tab.id, activePanelKey: null };
    case 'environments':
    case 'folder':
      return { requestId: null, activeChainId: null, activePanelKey: key };
    default:
      return { requestId: key, activeChainId: null, activePanelKey: null };
  }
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
  // Version 5: a collection's `mocks:<id>` tab became its `folder:<id>` tab.
  const tabs = Array.isArray(raw.openTabs)
    ? [...new Set(raw.openTabs.filter((t): t is string => typeof t === 'string' && !!t).map(normalizeTabKey))]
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
  // Version 4: panel tabs. A persisted active panel must be a known panel key and open.
  let activePanelKey = str(raw.activePanelKey);
  if (activePanelKey) activePanelKey = normalizeTabKey(activePanelKey);
  if (activePanelKey && (!isPanelTab(activePanelKey) || activeChainId)) activePanelKey = null;
  if (activePanelKey) {
    requestId = null;
    if (!tabs.includes(activePanelKey)) tabs.push(activePanelKey);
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
    activePanelKey,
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
      activePanelKey: null,
      envTarget: null,
      folderSections: {},
      folderFocus: null,
      folderDocTargets: {},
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
        usePanelDrafts.getState().forget();
        set({
          workspaceId: id,
          requestId: null,
          activeChainId: null,
          activePanelKey: null,
          envTarget: null,
          folderSections: {},
          folderFocus: null,
          folderDocTargets: {},
          openTabs: [],
          selectedExampleId: null,
        });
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
        const tabs = openTabs.filter((t) => !isRequestTab(t) || existingIds.has(t));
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
      pruneFolderTabs: (existingCollectionIds) => {
        const { openTabs, activePanelKey } = get();
        const tabs = openTabs.filter((t) => {
          const id = folderIdOfTab(t);
          return id === null || existingCollectionIds.has(id);
        });
        if (tabs.length === openTabs.length) return;
        for (const t of openTabs) if (!tabs.includes(t)) usePanelDrafts.getState().forget(t);
        const activeGone = activePanelKey !== null && !tabs.includes(activePanelKey);
        set({ openTabs: tabs, ...(activeGone ? { ...activation(tabs[tabs.length - 1] ?? null), selectedExampleId: null } : {}) });
      },
      openEnvironmentsTab: (target) => {
        const tabs = get().openTabs;
        set({
          openTabs: tabs.includes(ENVIRONMENTS_TAB_KEY) ? tabs : [...tabs, ENVIRONMENTS_TAB_KEY],
          ...activation(ENVIRONMENTS_TAB_KEY),
          envTarget: {
            environmentId: target?.environmentId ?? null,
            focusKey: target?.focusKey ?? null,
            nonce: (get().envTarget?.nonce ?? 0) + 1,
          },
          selectedExampleId: null,
        });
      },
      openFolderTab: (collectionId, target) => {
        const key = folderTabKey(collectionId);
        const { openTabs: tabs, folderSections, folderFocus } = get();
        const requestId = target?.requestId ?? null;
        // Focusing a request always lands on the docs (overview).
        const section = requestId ? 'overview' : target?.section;
        set({
          openTabs: tabs.includes(key) ? tabs : [...tabs, key],
          ...activation(key),
          selectedExampleId: null,
          ...(section ? { folderSections: { ...folderSections, [collectionId]: section } } : {}),
          ...(requestId
            ? { folderFocus: { collectionId, requestId, nonce: (folderFocus?.nonce ?? 0) + 1 } }
            : {}),
        });
      },
      setFolderSection: (collectionId, section) => {
        const cur = get().folderSections;
        if (cur[collectionId] === section) return;
        set({ folderSections: { ...cur, [collectionId]: section } });
      },
      openFolderDocs: (collectionId, targetId) => {
        get().openFolderTab(collectionId, { section: 'docs' });
        set({ folderDocTargets: { ...get().folderDocTargets, [collectionId]: targetId ?? collectionId } });
      },
      selectRequest: (id) => {
        if (!id) {
          set({ requestId: null, selectedExampleId: null });
          return;
        }
        const { requestId: current, openTabs: tabs } = get();
        // Opening a request leaves the chain board (its tab stays open).
        const next: Partial<SelectionState> = { requestId: id, activeChainId: null, activePanelKey: null };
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
        set({ openTabs: tabs, requestId: null, activeChainId: chainId, activePanelKey: null, selectedExampleId: null });
      },
      selectExample: (requestId, exampleId) => {
        const tabs = get().openTabs;
        const next: Partial<SelectionState> = {
          requestId,
          activeChainId: null,
          activePanelKey: null,
          selectedExampleId: exampleId,
        };
        if (!tabs.includes(requestId)) next.openTabs = [...tabs, requestId];
        set(next as SelectionState);
      },
      setSelectedExampleId: (id) => set({ selectedExampleId: id }),
      closeTab: (key) => {
        const { openTabs } = get();
        usePanelDrafts.getState().forget(key);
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
      closeAllTabs: () => {
        usePanelDrafts.getState().forget();
        set({ openTabs: [], requestId: null, activeChainId: null, activePanelKey: null, selectedExampleId: null });
      },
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
        activePanelKey: state.activePanelKey,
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
