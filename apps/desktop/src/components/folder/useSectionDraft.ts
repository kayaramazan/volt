// Working copy of one folder-tab section (auth, headers, variables).
//
// A folder tab only mounts the section on screen, so unsaved edits are
// stashed in the panel-drafts store when the section unmounts (another
// section, another tab) and restored when it is shown again — the same
// bookkeeping the Environments tab uses. The tab strip shows a dot while
// any section of the tab is dirty.

import { useEffect, useMemo, useRef, useState } from 'react';

import { isSourceDirty, stashPanelDraft, takePanelDraft, usePanelDrafts } from '@/stores/panelDrafts';

/**
 * @param tabKey   the folder tab key (`folder:<id>`)
 * @param source   section name, unique within the tab
 * @param saved    the saved value, or undefined while it loads
 * @param equal    whether a draft equals the saved value (decides "dirty")
 * @param readOnly a read-only section is never dirty
 */
export function useSectionDraft<T>(
  tabKey: string,
  source: string,
  saved: T | undefined,
  equal: (a: T, b: T) => boolean,
  readOnly: boolean,
) {
  const [restored] = useState(() => takePanelDraft<T>(tabKey, source));
  const [draft, setDraft] = useState<T | undefined>(restored ?? saved);
  const restoredPending = useRef(restored !== undefined);
  const loaded = saved !== undefined;

  // Seed once the saved value is there. Not on every refetch: the collections
  // list refetches on unrelated changes (sync pulls, reorders) and re-seeding
  // would wipe the user's edits. A restored draft wins over the first seed.
  useEffect(() => {
    if (!loaded) return;
    if (restoredPending.current) {
      restoredPending.current = false;
      return;
    }
    setDraft(saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const dirty = useMemo(
    () => !readOnly && draft !== undefined && saved !== undefined && !equal(draft, saved),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [readOnly, draft, saved],
  );
  useEffect(() => {
    usePanelDrafts.getState().setDirty(tabKey, source, dirty);
  }, [tabKey, source, dirty]);

  const latest = useRef(draft);
  latest.current = draft;
  useEffect(
    () => () => {
      if (isSourceDirty(tabKey, source)) stashPanelDraft(tabKey, source, latest.current);
    },
    [tabKey, source],
  );

  /** Throw the edits away and show the saved value again. */
  const reset = () => setDraft(saved);

  return { draft, setDraft, dirty, reset };
}
