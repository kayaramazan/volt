// F1-02 viewer read-only mode: pure helpers shared by the store, hooks and
// components (docs/decisions/F1-ui.md). The SQLite triggers in main are the
// enforcement; this only decides what the UI renders as read-only.

import { createContext, useContext } from 'react';

/** Error text raised by the trg_readonly_<table> triggers (and mapped by main). */
export const READ_ONLY_ERROR = 'WORKSPACE_READ_ONLY';

export const HINT_TEXT = {
  default: 'View-only workspace. You can send requests, but changes are not saved.',
  blocked: 'View-only workspace. Ask a team editor to make changes.',
} as const;
export type HintKind = keyof typeof HINT_TEXT;

export const VIEWER_TOOLTIP = 'You have view-only access to this workspace.';

export function isReadOnlyError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes(READ_ONLY_ERROR);
}

interface WorkspaceLike {
  id: string;
  ownerTeamId?: string | null;
  role?: string | null;
}

/**
 * Read-only applies to team workspaces where the caller is a viewer. Until
 * the workspace list is loaded the answer is "read-only" (no flicker of
 * editable controls); personal workspaces and editors are never read-only.
 */
export function isWorkspaceReadOnly(
  list: { personal?: WorkspaceLike[]; team?: WorkspaceLike[] } | undefined,
  workspaceId: string | null | undefined,
): boolean {
  if (!workspaceId) return false;
  if (!list) return true;
  const ws = list.team?.find((w) => w.id === workspaceId);
  return !!ws && ws.role === 'VIEWER';
}

/**
 * Sidebar context-menu entries a viewer keeps (UI spec). "Auth & headers…"
 * opens CollectionAuthModal, which renders view-only for a viewer: folder
 * auth and headers affect every request the viewer sends, so they can see them.
 * "Mocks…" (F3-03) opens the collection's mock routes read-only; a viewer can
 * still run the local mock server.
 */
const READ_ONLY_MENU = new Set([
  'Open',
  'Copy URL',
  'Copy as cURL',
  'Export…',
  'Export',
  'Auth & headers…',
  'Mocks…',
]);

export function readOnlyMenu<T extends { label: string }>(actions: T[], readOnly: boolean): T[] {
  return readOnly ? actions.filter((a) => READ_ONLY_MENU.has(a.label)) : actions;
}

/**
 * Read-only flag for nested editors (KeyValueEditor, CodeEditor). Provided
 * only around workspace-data editors; the default (false) means editable, so
 * personal workspaces and editors see no change.
 */
export const ReadOnlyContext = createContext(false);
export const useReadOnlyContext = () => useContext(ReadOnlyContext);
