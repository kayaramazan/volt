// Tab-closing helpers shared by the tab strip, the Cmd/Ctrl+W menu event and
// the sidebar delete actions. Centralised so every path applies the same
// "unsaved changes?" prompt and drops the request's draft/response state.

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { useSelection } from '@/stores/selection';
import { useDrafts, isDraftDirty } from '@/stores/drafts';
import { isPanelTab, isRequestTab, parseTab } from '@/lib/tabs';
import { isPanelDirty, usePanelDrafts } from '@/stores/panelDrafts';

export function useTabActions() {
  const qc = useQueryClient();

  /** Is the tab's draft different from what's saved in the DB? */
  const isTabDirty = useCallback(
    (id: string) => {
      // Chain boards autosave; closing their tab never discards anything.
      const kind = parseTab(id).kind;
      if (kind === 'chain') return false;
      // Environments keep an explicit Save; Mocks autosave (flushed on unmount).
      if (isPanelTab(id)) return isPanelDirty(usePanelDrafts.getState(), id);
      const draft = useDrafts.getState().drafts.get(id);
      const saved = qc.getQueryData(['request', id]);
      return isDraftDirty(draft, saved, id);
    },
    [qc],
  );

  /**
   * Close a tab (request id, `chain:<id>` or a panel tab). If the request has unsaved edits the user is asked first;
   * returns false when they chose to keep the tab open.
   */
  const closeTab = useCallback(
    (id: string, opts: { force?: boolean } = {}): boolean => {
      if (!opts.force && isTabDirty(id)) {
        const ok = confirm(
          isRequestTab(id)
            ? 'This request has unsaved changes. Close the tab and discard them?'
            : 'This tab has unsaved changes. Close it and discard them?',
        );
        if (!ok) return false;
      }
      if (isRequestTab(id)) useDrafts.getState().forgetRequest(id);
      useSelection.getState().closeTab(id);
      return true;
    },
    [isTabDirty],
  );

  /** Close several tabs at once. Prompts once if any of them is dirty. */
  const closeTabs = useCallback(
    (targets: string[]) => {
      if (targets.length === 0) return;
      if (targets.some(isTabDirty)) {
        const ok = confirm('Some tabs have unsaved changes. Close them and discard those edits?');
        if (!ok) return;
      }
      for (const id of targets) {
        if (isRequestTab(id)) useDrafts.getState().forgetRequest(id);
        useSelection.getState().closeTab(id);
      }
    },
    [isTabDirty],
  );

  /** Close every tab except `keepId` (or all when omitted). Prompts once if any is dirty. */
  const closeOtherTabs = useCallback(
    (keepId: string | null) => closeTabs(useSelection.getState().openTabs.filter((t) => t !== keepId)),
    [closeTabs],
  );

  return { isTabDirty, closeTab, closeTabs, closeOtherTabs };
}
