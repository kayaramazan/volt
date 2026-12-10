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
/** F6-02: a request or folder inside a folder only some members can edit. */
export const FOLDER_READ_ONLY_HINT = 'You can view this folder but not edit it.';
export type HintKind = keyof typeof HINT_TEXT;

export const VIEWER_TOOLTIP = 'You have view-only access to this workspace.';
/** F8-04: blocked-write text for a workspace read-only because of the plan. */
export const PLAN_READ_ONLY_HINT = 'This workspace is read-only because of your plan.';

export type ReadOnlyCause = 'viewer' | 'plan' | null;

/** Muted "why can't I edit" line: viewer text, or the plan text (F8-ui A3). */
export function readOnlyNote(cause: ReadOnlyCause): string {
  return cause === 'plan' ? PLAN_READ_ONLY_HINT : VIEWER_TOOLTIP;
}

/** Error text for a refused write (MCP chain ops and the like). */
export function blockedWriteText(cause: ReadOnlyCause): string {
  return cause === 'plan' ? PLAN_READ_ONLY_HINT : HINT_TEXT.blocked;
}

export function isReadOnlyError(err: unknown): boolean {
  if (!err) return false;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes(READ_ONLY_ERROR);
}

interface WorkspaceLike {
  id: string;
  ownerTeamId?: string | null;
  role?: string | null;
  /** F8-04: read-only because of the plan (local column from `readOnly: 'plan'`). */
  planReadOnly?: boolean | null;
}

/**
 * Read-only applies to team workspaces where the caller is a viewer. Until
 * the workspace list is loaded the answer is "read-only" (no flicker of
 * editable controls); personal workspaces and editors are read-only only when
 * the plan made them so (F8-04).
 */
export function isWorkspaceReadOnly(
  list: { personal?: WorkspaceLike[]; team?: WorkspaceLike[] } | undefined,
  workspaceId: string | null | undefined,
): boolean {
  if (!workspaceId) return false;
  if (!list) return true;
  return readOnlyCause(list, workspaceId) !== null;
}

/**
 * Why a loaded workspace is read-only: a team viewer (F1) or the plan (F8-04,
 * personal or team). Viewer wins so a real viewer keeps the Viewer badge.
 */
export function readOnlyCause(
  list: { personal?: WorkspaceLike[]; team?: WorkspaceLike[] } | undefined,
  workspaceId: string | null | undefined,
): ReadOnlyCause {
  if (!list || !workspaceId) return null;
  const team = list.team?.find((w) => w.id === workspaceId);
  if (team?.role === 'VIEWER') return 'viewer';
  const ws = team ?? list.personal?.find((w) => w.id === workspaceId);
  return ws?.planReadOnly ? 'plan' : null;
}

/**
 * Sidebar context-menu entries a viewer keeps (UI spec). "Auth & headers…"
 * opens the folder tab's Authorization section, view-only for a viewer: folder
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
  // Running sends requests; it changes nothing in the workspace.
  'Run folder…',
  'Auth & headers…',
  'Mocks…',
  // F4-02: viewers read the change history (restore is hidden for them).
  'Change history',
  // F6-01: reading access is enough to copy a link to the item.
  'Copy link',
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
