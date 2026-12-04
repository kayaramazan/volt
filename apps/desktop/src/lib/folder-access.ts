// F6-02 folder "Access" tab: copy and pure helpers (docs/decisions/F6-ui.md
// section 2, with the user decision: allowlist, OWNER only, Business only).
// No React, no timers.

import type { ShareErrorCode } from '@/lib/share-types';

export const ACCESS_COPY = {
  tab: 'Access',
  inherit: 'Everyone with access to this workspace can edit this folder.',
  ruleInherit: 'Open to all editors',
  ruleRestrict: 'Only these members can edit',
  hint: 'Everyone in the workspace can still view this folder. Workspace owners can always edit.',
  loading: 'Loading access…',
  loadError: "Couldn't load folder access.",
  saveError: "Couldn't save access. Try again.",
  offline: "You're offline. Reconnect to change access.",
  notOwner: 'Only workspace owners can change folder access.',
  upsell: 'Folder access is available on the Business plan.',
  adminNote: 'Ask your company admin to upgrade.',
  canEdit: 'Can edit',
  canView: 'Can view',
  search: 'Search members',
  loadMore: 'Load more',
  saved: 'Folder access saved.',
  reset: 'Reset to open access',
  resetConfirm: "Remove this folder's custom access?",
  noMembers: 'No other members to list.',
  inheritedFrom: (parent: string) => `Inherited from "${parent}"`,
  parentRule: (parent: string) => `A parent folder ("${parent}") also limits who can edit here. Members must be allowed in every restricted folder above.`,
} as const;

/** Members shown per page and the search threshold (UI spec). */
export const ACCESS_PAGE = 50;
export const ACCESS_SEARCH_MIN = 20;
/** Server cap on the allowlist. */
export const ACCESS_MAX_EDITORS = 100;

export function saveErrorText(code: ShareErrorCode): string {
  switch (code) {
    case 'OFFLINE':
      return ACCESS_COPY.offline;
    case 'FORBIDDEN':
      return ACCESS_COPY.notOwner;
    case 'PLAN_LIMIT':
      return ACCESS_COPY.upsell;
    case 'PLAN_READ_ONLY':
      return 'This workspace is read-only because of your plan.';
    default:
      return ACCESS_COPY.saveError;
  }
}

export type AccessRule = 'inherit' | 'restrict';

/** The wire value to save: null removes the rule; a list (maybe empty = owners only). */
export function editorsToSave(rule: AccessRule, memberIds: readonly string[], canEdit: ReadonlySet<string>): string[] | null {
  if (rule === 'inherit') return null;
  const ids = memberIds.filter((id) => canEdit.has(id));
  return ids.slice(0, ACCESS_MAX_EDITORS);
}

export function sameEditors(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (a.length !== b.length) return false;
  const set = new Set(a.map((x) => x.toLowerCase()));
  return b.every((x) => set.has(x.toLowerCase()));
}

/** Case-insensitive name filter; `visible` caps how many rows render (50 per "Load more"). */
export function filterAccessMembers<T extends { name: string }>(members: readonly T[], query: string, visible: number): { rows: T[]; total: number } {
  const q = query.trim().toLowerCase();
  const all = q ? members.filter((m) => m.name.toLowerCase().includes(q)) : members;
  return { rows: all.slice(0, Math.max(0, visible)), total: all.length };
}

/** Name of the nearest ancestor folder that has its own rule (for the "also limits" note). */
export function nearestRuleAncestor(
  folderId: string,
  folders: ReadonlyArray<{ id: string; name: string; parentId: string | null; editors?: readonly string[] | null }>,
): string | null {
  const byId = new Map(folders.map((f) => [f.id, f] as const));
  let cur = byId.get(folderId)?.parentId ?? null;
  for (let depth = 0; cur && depth < 64; depth++) {
    const f = byId.get(cur);
    if (!f) return null;
    if (f.editors != null) return f.name;
    cur = f.parentId;
  }
  return null;
}
