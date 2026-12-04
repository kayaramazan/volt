// Unsaved-edit bookkeeping for panel tabs (Environments). Only the active
// tab's page is mounted, so an editor stashes its working state here when it
// unmounts and restores it when the tab is shown again. Bounded: at most one
// stash per source (environments editor, globals editor).

import { create } from 'zustand';

interface PanelDraftsState {
  /** `<tabKey>#<source>` → has unsaved edits. */
  dirty: Record<string, true>;
  setDirty: (tabKey: string, source: string, dirty: boolean) => void;
  /** Drop everything for one tab (closed) or all tabs (workspace switch). */
  forget: (tabKey?: string) => void;
}

const stash = new Map<string, unknown>();
const id = (tabKey: string, source: string) => `${tabKey}#${source}`;

export const usePanelDrafts = create<PanelDraftsState>((set, get) => ({
  dirty: {},
  setDirty: (tabKey, source, dirty) => {
    const k = id(tabKey, source);
    const cur = get().dirty;
    if (dirty === (k in cur)) return;
    const next = { ...cur };
    if (dirty) next[k] = true;
    else delete next[k];
    set({ dirty: next });
  },
  forget: (tabKey) => {
    if (tabKey === undefined) {
      stash.clear();
      set({ dirty: {} });
      return;
    }
    const prefix = `${tabKey}#`;
    for (const k of [...stash.keys()]) if (k.startsWith(prefix)) stash.delete(k);
    const cur = get().dirty;
    const keys = Object.keys(cur).filter((k) => k.startsWith(prefix));
    if (keys.length === 0) return;
    const next = { ...cur };
    for (const k of keys) delete next[k];
    set({ dirty: next });
  },
}));

export const isPanelDirty = (s: Pick<PanelDraftsState, 'dirty'>, tabKey: string): boolean => {
  const prefix = `${tabKey}#`;
  return Object.keys(s.dirty).some((k) => k.startsWith(prefix));
};

export function stashPanelDraft(tabKey: string, source: string, value: unknown): void {
  stash.set(id(tabKey, source), value);
}
/** Remove and return the stashed state, if any. */
export function takePanelDraft<T>(tabKey: string, source: string): T | undefined {
  const k = id(tabKey, source);
  const v = stash.get(k) as T | undefined;
  stash.delete(k);
  return v;
}

export const isSourceDirty = (tabKey: string, source: string): boolean =>
  id(tabKey, source) in usePanelDrafts.getState().dirty;
