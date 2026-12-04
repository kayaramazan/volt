// F4-02 "Last edited by" (docs/decisions/F4-ui.md §1–2). Data comes from
// columns the normal sync pull fills (updated_by, updated_by_name, edited_at):
// no request. The relative time is computed when the line renders, never
// ticked. The panel itself is a lazy chunk (ChangeHistoryDialog).

import { useCallback } from 'react';

import { useAuthStatus, useWorkspaces } from '@/hooks/useData';
import { findWorkspace } from '@/lib/plan';
import { lastEditedParts, type EditMeta, type HistoryTable } from '@/lib/change-history';
import { cn } from '@/lib/util';
import { useModals } from '@/stores/modals';

/** Signed-in user id (desktop-only `userId` of auth:status) and sign-in state. */
export function useMe(): { meId: string | null; signedIn: boolean } {
  const { data } = useAuthStatus();
  return {
    meId: (data as { userId?: string | null } | undefined)?.userId ?? null,
    signedIn: !!data?.loggedIn,
  };
}

/**
 * Opener for the history panel, or null where there is no server history
 * (signed out, local-only workspace).
 */
export function useChangeHistoryOpener(workspaceId: string | null | undefined) {
  const { signedIn } = useMe();
  const { data: workspaces } = useWorkspaces();
  const { open } = useModals();
  const ws = findWorkspace(workspaces as never, workspaceId) as { localOnly?: boolean } | undefined;
  const available = signedIn && !!ws && !ws.localOnly;
  const openHistory = useCallback(
    (table: HistoryTable, rowId: string, name: string) => {
      if (!workspaceId) return;
      open({ kind: 'change-history', workspaceId, table, rowId, name });
    },
    [open, workspaceId],
  );
  return available ? openHistory : null;
}

/** Tooltip text for a sidebar folder row (no new DOM in the tree). */
export function useLastEditedTitle(meta: EditMeta | null | undefined): string | undefined {
  const { meId, signedIn } = useMe();
  return lastEditedParts(meta, meId, signedIn)?.text;
}

/**
 * Muted `Last edited by Ayse · 3 min ago` link that opens the history panel.
 * Renders nothing for rows never synced or when signed out.
 */
export function LastEditedLine({
  meta,
  workspaceId,
  table,
  rowId,
  name,
  className,
}: {
  meta: EditMeta | null | undefined;
  workspaceId: string;
  table: HistoryTable;
  rowId: string;
  name: string;
  className?: string;
}) {
  const { meId, signedIn } = useMe();
  const openHistory = useChangeHistoryOpener(workspaceId);
  const parts = lastEditedParts(meta, meId, signedIn);
  if (!parts || !openHistory) return null;
  return (
    <button
      type="button"
      onClick={() => openHistory(table, rowId, name)}
      title={parts.title}
      className={cn(
        'flex min-w-0 max-w-full items-center text-left text-[11px] text-text-muted hover:text-text hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
        className,
      )}
    >
      <span className="shrink-0">Last edited by&nbsp;</span>
      <span className="truncate">{parts.name}</span>
      <span className="shrink-0">&nbsp;· {parts.time}</span>
    </button>
  );
}
