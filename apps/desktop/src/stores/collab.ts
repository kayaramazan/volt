// F5 collaboration state in the renderer: which workspaces have comments
// (flags), the unread number and the presence of the rows on screen. All of
// it arrives as `collab:*` events from main, which sends them only while the
// window is visible (one batch on show); nothing here polls or keeps a timer.
// Three small values, replaced wholesale on each event.

import { create } from 'zustand';

import type { CollabEvent, CollabState } from '@/lib/collab-types';

interface CollabStore {
  /** Workspace ids with comments / presence / notifications on. */
  collab: ReadonlySet<string>;
  /** Team workspaces on a plan without collaboration (locked entry). */
  gated: ReadonlySet<string>;
  /** The server answered the unread count: the bell is shown. */
  available: boolean;
  unread: number;
  /** Viewers (user ids, never me) of the rows this window watches. */
  presence: { workspaceId: string | null; byRow: Readonly<Record<string, readonly string[]>> };
  /** Rows this window shows presence for: the active request tab and an open folder modal. */
  rows: { tab: string | null; folder: string | null };
  setRow(kind: 'tab' | 'folder', id: string | null): void;
  hydrate(s: CollabState): void;
  apply(e: CollabEvent): void;
  reset(): void;
}

const EMPTY: ReadonlySet<string> = new Set();
const NO_PRESENCE = { workspaceId: null, byRow: {} } as const;

export const useCollab = create<CollabStore>((set) => ({
  collab: EMPTY,
  gated: EMPTY,
  available: false,
  unread: 0,
  presence: NO_PRESENCE,
  rows: { tab: null, folder: null },
  setRow: (kind, id) => set((s) => (s.rows[kind] === id ? s : { rows: { ...s.rows, [kind]: id } })),
  hydrate: (s) => set({ collab: new Set(s.collab), gated: new Set(s.gated), available: s.available, unread: s.unread }),
  apply: (e) => {
    switch (e.type) {
      case 'collab:flags':
        set((s) => ({
          collab: new Set(e.collab),
          gated: new Set(e.gated),
          // Presence of a workspace that lost collaboration is dropped.
          presence: s.presence.workspaceId && !e.collab.includes(s.presence.workspaceId) ? NO_PRESENCE : s.presence,
        }));
        return;
      case 'collab:unread':
        set({ unread: e.count, available: e.available });
        return;
      case 'collab:presence':
        set({ presence: { workspaceId: e.workspaceId, byRow: e.byRow } });
        return;
      default:
    }
  },
  reset: () => set({ collab: EMPTY, gated: EMPTY, available: false, unread: 0, presence: NO_PRESENCE }),
}));

/** Collaboration is on for this workspace (comments, presence, mention picker). */
export const selectCollabOn = (workspaceId: string | null | undefined) => (s: CollabStore) =>
  !!workspaceId && s.collab.has(workspaceId);

/** A team workspace whose plan lacks collaboration: the Comments button shows a lock. */
export const selectCollabGated = (workspaceId: string | null | undefined) => (s: CollabStore) =>
  !!workspaceId && s.gated.has(workspaceId);

/**
 * F6-00: the bell shows only when the server answers notifications AND some
 * workspace has collaboration on (a Free-only account has nothing to read).
 */
export const selectBellVisible = (s: CollabStore) => s.available && s.collab.size > 0;
