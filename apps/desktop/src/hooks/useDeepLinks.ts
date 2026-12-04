// F2-DL renderer side: reacts to one-off deeplink:* events from main. No
// polling; the listener is a single subscription for the app's lifetime.

import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

import { onVoltEvent, voltApi } from '@/lib/volt-api';
import { LINK_COPY, SYNCING_TEXT, isWaitEvent, resolveItemLink, waitStep, type ItemRef, type LinkEvent } from '@/lib/share-link';
import { toast } from '@/stores/toasts';
import { useDeepLinks } from '@/stores/deeplink';
import { useReveal } from '@/stores/reveal';
import { useSelection } from '@/stores/selection';

export function useDeepLinkEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    // A link delivered before this mounted is still in main's slot.
    void useDeepLinks.getState().refresh();
    const off = onVoltEvent((event: unknown) => {
      const le = event as LinkEvent;
      if (waitingLink && isWaitEvent(le, waitingLink)) void settleWaiting(le, qc);
      const e = event as { kind?: string; ok?: boolean };
      switch (e?.kind) {
        case 'deeplink:invite':
          useDeepLinks.getState().bumpInvite();
          void useDeepLinks.getState().refresh();
          break;
        case 'deeplink:item':
          void useDeepLinks.getState().refresh();
          break;
        case 'deeplink:reset':
          void useDeepLinks.getState().refresh();
          break;
        case 'deeplink:verify':
          if (e.ok) {
            toast.success('Email verified.');
            qc.invalidateQueries({ queryKey: ['account-info'] });
          } else {
            toast.error('This verification link is invalid or has expired.');
          }
          break;
        case 'deeplink:invalid':
          toast.error("This invite link isn't valid.");
          break;
      }
    });
    return off;
  }, [qc]);
}

/**
 * F6-01: open a `volt://item/...` link. Main holds one link (ids only) until
 * the user is signed in; then it is taken once and resolved against the local
 * data: the item opens if it exists and is live, else one "Not available"
 * toast. Never sends, runs or edits anything. No listener of its own.
 */
export function useItemLinkOpener(signedIn: boolean) {
  const qc = useQueryClient();
  const pending = useDeepLinks((d) => d.item);
  useEffect(() => {
    if (!signedIn || !pending) return;
    let alive = true;
    void (async () => {
      try {
        const res = (await voltApi.authExt({ op: 'itemTake' })) as { item?: ItemRef | null };
        useDeepLinks.getState().clear('item');
        if (!alive || !res.item) return;
        await openItemLink(res.item, qc);
      } catch {
        toast.error(LINK_COPY.notAvailable);
      }
    })();
    return () => {
      alive = false;
    };
  }, [signedIn, pending, qc]);
}

/** F6-01: the one link waiting for its workspace's first pull ("Syncing…"). Module state, no timer. */
let waitingLink: ItemRef | null = null;

async function lookupItem(ref: ItemRef, qc: QueryClient): Promise<'open-request' | 'open-folder' | 'not-available'> {
  const workspaces = (await qc.fetchQuery({
    queryKey: ['workspaces'],
    queryFn: () => voltApi['workspace:list']({}),
    staleTime: 0,
  })) as { personal: Array<{ id: string }>; team: Array<{ id: string }> };
  const workspaceKnown = [...workspaces.personal, ...workspaces.team].some((w) => w.id === ref.workspaceId);
  let request: { id: string; workspaceId: string; deletedAt?: number | null } | null = null;
  let folder: { id: string; workspaceId: string; deletedAt?: number | null } | null = null;
  if (workspaceKnown) {
    if (ref.type === 'r') {
      request = ((await voltApi['apiRequest:get']({ id: ref.id }).catch(() => null)) as typeof request) ?? null;
    } else {
      const folders = (await voltApi['collection:list']({ workspaceId: ref.workspaceId })) as Array<{ id: string; workspaceId: string }>;
      folder = folders.find((f) => f.id === ref.id) ?? null;
    }
  }
  return resolveItemLink(ref, { workspaceKnown, request, folder });
}

function showItem(ref: ItemRef, outcome: 'open-request' | 'open-folder') {
  useSelection.getState().setWorkspaceId(ref.workspaceId);
  if (outcome === 'open-request') useSelection.getState().selectRequest(ref.id);
  else useReveal.getState().revealFolder(ref.id);
}

async function settleWaiting(ev: LinkEvent, qc: QueryClient) {
  const ref = waitingLink;
  if (!ref) return;
  let outcome: Awaited<ReturnType<typeof lookupItem>> = 'not-available';
  try {
    outcome = await lookupItem(ref, qc);
  } catch {
    /* treated as missing */
  }
  if (waitingLink !== ref) return; // a newer link replaced it meanwhile
  const step = waitStep(ev, outcome !== 'not-available');
  if (step === 'keep') return;
  waitingLink = null;
  if (step === 'open' && outcome !== 'not-available') showItem(ref, outcome);
  else toast.error(LINK_COPY.notAvailable);
}

/** Open now if the item is here; otherwise wait (one slot) for the workspace's first pull. */
export async function openItemLink(ref: ItemRef, qc: QueryClient): Promise<void> {
  waitingLink = null;
  const outcome = await lookupItem(ref, qc);
  if (outcome === 'not-available') {
    waitingLink = ref;
    toast.info(SYNCING_TEXT);
    return;
  }
  showItem(ref, outcome);
}
