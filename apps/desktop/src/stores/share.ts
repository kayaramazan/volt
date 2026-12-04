// F6: what the plan allows for sharing, per workspace (publish docs, folder
// permissions). Arrives from main as one `share:flags` event per change plus
// one `share:call state` read on mount; nothing polls and there is no timer.

import { create } from 'zustand';

import type { ShareFlagsView } from '@/lib/share-types';

interface ShareStore {
  flags: Readonly<Record<string, ShareFlagsView>>;
  set(flags: Record<string, ShareFlagsView>): void;
  reset(): void;
}

export const useShare = create<ShareStore>((set) => ({
  flags: {},
  set: (flags) => set({ flags }),
  reset: () => set({ flags: {} }),
}));

/** Flags of one workspace; undefined = old backend or not loaded: the UI hides the feature. */
export const selectShare = (workspaceId: string | null | undefined) => (s: ShareStore) =>
  workspaceId ? s.flags[workspaceId] : undefined;
