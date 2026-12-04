// F6: feeds the share-flags store from main. Mounted once in App; the
// subscription is removed on sign-out and unmount. One `share:call state` read
// on mount, then events only: no polling.

import { useCallback, useEffect } from 'react';

import { useMe } from '@/components/history/LastEdited';
import { useSyncStatus, useWorkspaces } from '@/hooks/useData';
import { findWorkspace, planStatusOf, scopeEntry, workspaceScope, type PlanEntry } from '@/lib/plan';
import { LINK_COPY, linkState, voltItemUrl, webItemUrl, type ItemKind } from '@/lib/share-link';
import { toast } from '@/stores/toasts';
import { onVoltEvent } from '@/lib/volt-api';
import type { ShareEvent, ShareFlagsView } from '@/lib/share-types';
import { useShare } from '@/stores/share';

export function useShareBridge(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) {
      useShare.getState().reset();
      return;
    }
    let alive = true;
    const off = onVoltEvent((event) => {
      const e = event as unknown as ShareEvent;
      if (e?.type === 'share:flags' && e.flags && typeof e.flags === 'object') useShare.getState().set(e.flags);
    });
    void window.volt
      .share({ op: 'state' })
      .then((s) => {
        const flags = (s as { flags?: Record<string, ShareFlagsView> } | null)?.flags;
        if (alive && flags) useShare.getState().set(flags);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      off();
    };
  }, [signedIn]);
}

/**
 * F6-01 "Copy link": whether a row can have a link, and the copy action. The
 * HTTPS base is read from main only when a link is copied (no request while idle).
 */
export function useCopyItemLink(workspaceId: string | null | undefined) {
  const { signedIn } = useMe();
  const { data: workspaces } = useWorkspaces();
  const ws = findWorkspace(workspaces as never, workspaceId) as { localOnly?: boolean } | undefined;
  const stateOf = useCallback(
    (remoteRevision: string | number | null | undefined) =>
      linkState({ signedIn, localOnly: ws?.localOnly, remoteRevision }),
    [signedIn, ws?.localOnly],
  );
  const copy = useCallback(
    async (type: ItemKind, id: string) => {
      if (!workspaceId) return;
      const ref = { workspaceId, type, id };
      try {
        const res = (await window.volt.share({ op: 'linkBase' })) as { base?: string };
        const url = (res.base ? webItemUrl(res.base, ref) : null) ?? voltItemUrl(ref);
        if (!url) throw new Error('bad ids');
        await navigator.clipboard.writeText(url);
        toast.success(LINK_COPY.copied);
      } catch {
        toast.error(LINK_COPY.copyFailed);
      }
    },
    [workspaceId],
  );
  return { stateOf, copy };
}

/** Upgrade entry for a plan without a sharing feature: the button for owners and individuals, else a note. */
export function useShareUpsell(workspaceId: string | null | undefined, adminNote: string): PlanEntry | null {
  const { data: workspaces } = useWorkspaces();
  const { data: sync } = useSyncStatus();
  const account = planStatusOf(sync)?.account;
  const ws = findWorkspace(workspaces as never, workspaceId);
  if (!account || !ws) return null;
  const scope = workspaceScope(account, ws);
  if (!scope) return null;
  return scopeEntry(account, scope) ?? { kind: 'note', text: adminNote };
}
