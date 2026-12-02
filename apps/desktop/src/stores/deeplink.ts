// What main is holding for the user: a pending invite and/or a pending reset
// link. Booleans only; the code and the token never leave the main process.

import { create } from 'zustand';
import { voltApi } from '@/lib/volt-api';

interface DeepLinkState {
  invite: boolean;
  reset: boolean;
  /** Bumps on every invite link, so an open confirm re-fetches the (new) preview. */
  inviteSeq: number;
  bumpInvite: () => void;
  refresh: () => Promise<void>;
  clear: (what: 'invite' | 'reset') => void;
}

export const useDeepLinks = create<DeepLinkState>((set) => ({
  invite: false,
  reset: false,
  inviteSeq: 0,
  bumpInvite: () => set((d) => ({ inviteSeq: d.inviteSeq + 1 })),
  refresh: async () => {
    try {
      const s = (await voltApi.authExt({ op: 'state' })) as { invite?: boolean; reset?: boolean };
      set({ invite: !!s.invite, reset: !!s.reset });
    } catch {
      /* main not reachable: keep the previous state */
    }
  },
  clear: (what) => set({ [what]: false } as Partial<DeepLinkState>),
}));
