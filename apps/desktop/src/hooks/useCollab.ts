// F5 hooks shared by the small always-mounted stubs and the lazy dialogs.

import { useQuery } from '@tanstack/react-query';

import { useAuthStatus, useSyncStatus, useWorkspaces } from '@/hooks/useData';
import type { CollabResult, MemberItem } from '@/lib/collab-types';
import { findWorkspace } from '@/lib/plan';
import { selectCollabGated, selectCollabOn, useCollab } from '@/stores/collab';

export interface CollabAvailability {
  signedIn: boolean;
  /** Comments, presence and the mention picker are on. */
  on: boolean;
  /** Team workspace on a plan without collaboration: locked entry, no requests. */
  gated: boolean;
}

/** Signed out, personal and old-backend workspaces: nothing (on = gated = false). */
export function useCollabAvailability(workspaceId: string | null | undefined): CollabAvailability {
  const { data: auth } = useAuthStatus();
  const on = useCollab(selectCollabOn(workspaceId));
  const gated = useCollab(selectCollabGated(workspaceId));
  const signedIn = !!auth?.loggedIn;
  return { signedIn, on: signedIn && on, gated: signedIn && !on && gated };
}

export function useIsOffline(): boolean {
  const { data } = useSyncStatus();
  return (data as { state?: string } | undefined)?.state === 'offline';
}

/** Role of the signed-in user in the workspace (OWNER may delete any comment). */
export function useWorkspaceRole(workspaceId: string | null | undefined): string | null {
  const { data } = useWorkspaces();
  const ws = findWorkspace(data as never, workspaceId) as { role?: string | null } | undefined;
  return ws?.role ?? null;
}

let memberKey = 0;

/**
 * Members of the owning team for the @ picker and the presence names. One
 * request per workspace, kept 5 minutes (gcTime) and never refetched on focus;
 * only runs when `enabled` (first "@" keystroke, or someone else is viewing).
 */
export function useMembers(workspaceId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['collab-members', workspaceId],
    enabled: enabled && !!workspaceId,
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async (): Promise<MemberItem[]> => {
      const res = (await window.volt.collab({
        op: 'members',
        key: `members-${memberKey++ % 1000}`,
        workspaceId: workspaceId!,
      })) as CollabResult<MemberItem[]>;
      if (!res.ok) throw new Error(res.code);
      return res.data;
    },
  });
}
