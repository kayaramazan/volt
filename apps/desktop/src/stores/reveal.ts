// F6-01: ask the sidebar to open a folder (and its ancestors) and scroll to
// it, once per share link. Plain state, no persistence, no timer.

import { create } from 'zustand';

interface RevealState {
  folderId: string | null;
  /** Bumps on every call so revealing the same folder twice re-opens it. */
  seq: number;
  revealFolder: (id: string) => void;
  clear: () => void;
}

export const useReveal = create<RevealState>((set) => ({
  folderId: null,
  seq: 0,
  revealFolder: (id) => set((s) => ({ folderId: id, seq: s.seq + 1 })),
  clear: () => set({ folderId: null }),
}));
