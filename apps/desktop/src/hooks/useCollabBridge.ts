// F5: feeds the collaboration store from main. Mounted once in App while
// signed in; the subscription is removed on sign-out and unmount. One
// `collab:call state` read on mount (for what was missed before the
// listener existed), then events only: no polling.

import { useEffect } from 'react';

import { onVoltEvent } from '@/lib/volt-api';
import type { CollabEvent, CollabState } from '@/lib/collab-types';
import { useCollab } from '@/stores/collab';
import { useSelection } from '@/stores/selection';

export function useCollabBridge(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) {
      useCollab.getState().reset();
      return;
    }
    let alive = true;
    const off = onVoltEvent((event) => {
      const e = event as unknown as { type?: string };
      if (typeof e.type === 'string' && e.type.startsWith('collab:') && e.type !== 'collab:comments') {
        useCollab.getState().apply(event as unknown as CollabEvent);
      }
    });
    void window.volt
      .collab({ op: 'state' })
      .then((s) => {
        if (alive) useCollab.getState().hydrate(s as CollabState);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      off();
    };
  }, [signedIn]);
}

/**
 * Tells main which workspace, row and rows this window announces and watches
 * (the active request tab, or an open folder modal). Sent on change only; a
 * workspace without collaboration sends nothing after the first null.
 */
export function useCollabViewSync(signedIn: boolean) {
  const workspaceId = useSelection((s) => s.workspaceId);
  const on = useCollab((s) => !!workspaceId && s.collab.has(workspaceId));
  const tab = useCollab((s) => s.rows.tab);
  const folder = useCollab((s) => s.rows.folder);
  useEffect(() => {
    if (!signedIn) {
      lastView = '';
      return;
    }
    const active = on && workspaceId;
    const announce = folder ?? tab;
    const watch = [tab, folder].filter((r): r is string => !!r);
    const key = active ? `${workspaceId}|${announce ?? ''}|${watch.join(',')}` : '';
    if (key === lastView) return;
    lastView = key;
    void window.volt
      .collab(
        active
          ? { op: 'view', workspaceId, announce: announce ?? null, watch }
          : { op: 'view', workspaceId: null, announce: null, watch: [] },
      )
      .catch(() => undefined);
  }, [signedIn, on, workspaceId, tab, folder]);
  // Sign-out or unmount: forget what was sent so the next sign-in sends again.
  useEffect(() => () => void (lastView = ''), []);
}
let lastView = '';
