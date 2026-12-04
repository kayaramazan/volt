// Bridge from main process events to TanStack Query cache invalidation.
//
// The sync engine in main process emits:
//   - sync:stateChanged    (UI status indicator updates)
//   - data:changed         (a workspace's data was updated by pull)
//   - sync:conflictDetected (a local dirty row was overwritten)
//   - auth:statusChanged   (session expired; renderer shows signed-out)
//
// We invalidate the relevant query keys so the UI re-fetches.

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { onVoltEvent } from '@/lib/volt-api';
import { mergedToastText, type MergedEvent } from '@/lib/change-history';
import { useModals } from '@/stores/modals';
import { toast } from '@/stores/toasts';
import { markSessionExpired } from '@/lib/session-expired';

export function useSyncEvents() {
  const qc = useQueryClient();

  useEffect(() => {
    // The pending-changes count moves with local edits, which emit no sync
    // event. Refresh it once after a burst of successful mutations (only when
    // signed in, since a signed-out app always reports "offline").
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = qc.getMutationCache().subscribe((ev) => {
      if (ev.type !== 'updated' || ev.action.type !== 'success' || timer !== null) return;
      const auth = qc.getQueryData<{ loggedIn?: boolean }>(['auth-status']);
      if (!auth?.loggedIn) return;
      timer = setTimeout(() => {
        timer = null;
        void qc.invalidateQueries({ queryKey: ['sync-status'] });
      }, 1_000);
    });
    const off = onVoltEvent((event) => {
      const e = event as { type: string; kind?: string; workspaceId?: string; table?: string };
      if (e.kind === 'mock:status') {
        qc.invalidateQueries({ queryKey: ['mock-status'] });
        return;
      }

      switch (e.type) {
        case 'auth:statusChanged':
          // Main dropped the session (401). Show signed-out right away and
          // let the sign-in screen explain why; no polling involved.
          qc.setQueryData(['auth-status'], { loggedIn: false, email: null, name: null });
          qc.invalidateQueries({ queryKey: ['sync-status'] });
          markSessionExpired();
          break;
        case 'sync:stateChanged':
          qc.invalidateQueries({ queryKey: ['sync-status'] });
          break;
        case 'data:changed':
          // Row changes move the pending-changes count (MCP edits, pulls).
          if (
            e.table === 'collection' ||
            e.table === 'request' ||
            e.table === 'environment' ||
            e.table === 'globals' ||
            e.table === 'chain_board'
          ) {
            qc.invalidateQueries({ queryKey: ['sync-status'] });
          }
          // Specific table → specific query key
          if (e.table === 'collection') {
            qc.invalidateQueries({ queryKey: ['collections', e.workspaceId] });
            // The active-mock count is derived from collections' mocks.
            qc.invalidateQueries({ queryKey: ['mock-status'] });
          } else if (e.table === 'request') {
            qc.invalidateQueries({ queryKey: ['requests', e.workspaceId] });
            qc.invalidateQueries({ queryKey: ['request'] });
          } else if (e.table === 'environment') {
            qc.invalidateQueries({ queryKey: ['environments', e.workspaceId] });
            qc.invalidateQueries({ queryKey: ['active-env', e.workspaceId] });
          } else if (e.table === 'globals') {
            // F3-01: a teammate's shared globals arrived by pull.
            qc.invalidateQueries({ queryKey: ['globals', e.workspaceId] });
          } else if (e.table === 'chain_board') {
            // F3-02: the open chain panel refreshes its own cache (ChainBoard).
          } else if (e.table === 'workspace') {
            // A team workspace was added, renamed or removed remotely.
            qc.invalidateQueries({ queryKey: ['workspaces'] });
          }
          break;
        case 'sync:conflictDetected':
          // Conflict banner reads conflict log directly via a query (added below)
          qc.invalidateQueries({ queryKey: ['conflicts', e.workspaceId] });
          break;
        case 'sync:merged': {
          // F4-04: one toast per sync batch; "View history" opens the panel.
          const m = event as unknown as MergedEvent;
          toast.action(mergedToastText(m), {
            label: 'View history',
            onClick: () =>
              useModals.getState().open({
                kind: 'change-history',
                workspaceId: m.workspaceId,
                table: 'request',
                rowId: m.requestId,
                name: m.requestName,
              }),
          });
          break;
        }
      }
    });
    return () => {
      off();
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [qc]);
}
