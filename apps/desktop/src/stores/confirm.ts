// In-app replacement for window.confirm(): `await confirmDialog({...})`
// resolves true when the user confirms, false on Cancel / Escape / outside
// click. Rendered by <ConfirmHost /> (components/ui/ConfirmDialog.tsx).

import { create } from 'zustand';

export interface ConfirmOptions {
  title: string;
  /** Body text; blank lines separate paragraphs. */
  message?: string;
  /** Label of the confirming button (a verb: "Delete", "Discard"). */
  confirmLabel: string;
  cancelLabel?: string;
  /** 'danger' for actions that lose data: red icon and button. */
  tone?: 'default' | 'danger';
}

interface Pending {
  options: ConfirmOptions;
  resolve: (ok: boolean) => void;
}

interface ConfirmState {
  pending: Pending | null;
  ask: (options: ConfirmOptions) => Promise<boolean>;
  answer: (ok: boolean) => void;
}

export const useConfirm = create<ConfirmState>((set, get) => ({
  pending: null,
  ask: (options) =>
    new Promise<boolean>((resolve) => {
      // One question at a time: a new one cancels the one still open.
      get().pending?.resolve(false);
      set({ pending: { options, resolve } });
    }),
  answer: (ok) => {
    const p = get().pending;
    if (!p) return;
    set({ pending: null });
    p.resolve(ok);
  },
}));

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return useConfirm.getState().ask(options);
}
