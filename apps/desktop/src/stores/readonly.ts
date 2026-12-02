// F1-02: the single dismissible "view-only workspace" hint strip. Session
// memory only (no persistence, no timers). A blocked write re-shows it with
// the "Ask a team editor" text; repeated attempts just set the same state, so
// hints never stack.

import { create } from 'zustand';

import type { HintKind } from '@/lib/readonly';

interface ReadOnlyHintState {
  dismissed: boolean;
  kind: HintKind;
  dismiss: () => void;
  showBlocked: () => void;
}

export const useReadOnlyHint = create<ReadOnlyHintState>((set, get) => ({
  dismissed: false,
  kind: 'default',
  dismiss: () => set({ dismissed: true }),
  showBlocked: () => {
    const s = get();
    if (!s.dismissed && s.kind === 'blocked') return; // already showing
    set({ dismissed: false, kind: 'blocked' });
  },
}));

/** Call on a blocked write attempt (rejected mutation, locked shortcut). */
export function showReadOnlyHint() {
  useReadOnlyHint.getState().showBlocked();
}
