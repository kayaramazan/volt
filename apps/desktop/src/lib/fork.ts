// F6b fork and merge, renderer side (docs/decisions/F6.md "F6-03", F6-ui.md
// section 3): copy, error wording and the pure state of the merge dialog.
// No React, no timers, no IPC.

import { diffBlocks, type DiffBlock } from '@/lib/change-history';
import { MERGE_MAX_ROWS } from '@/lib/fork-types';
import type {
  ForkDirection,
  ForkErrorCode,
  ForkPick,
  ForkResolution,
  ForkRowDiff,
  ForkStatus,
  PreviewRow,
} from '@/lib/fork-types';

export const FORK_COPY = {
  menuFork: 'Fork…',
  menuMerge: 'Merge…',
  badge: 'Fork of another collection',
  forkTitle: 'Fork collection',
  forkIntro: 'Copy this collection into another team workspace. Secrets and environments are not copied.',
  target: 'Target workspace',
  targetPlaceholder: 'Choose a workspace',
  noTargets: 'You need a team workspace where you can edit, in the same company, to fork into.',
  fork: 'Fork',
  forking: 'Forking…',
  forkFailed: "Couldn't fork this collection. Try again.",
  forked: (name: string) => `Forked into ${name}.`,
  notCopied: 'Secret values are not copied. Enter them on this device after the fork.',
  businessOnly: 'Fork and merge are available on the Business plan.',
  adminNote: 'Ask your company admin to upgrade.',
  mergeTitle: 'Fork and merge',
  mergeIntro: 'Compare this fork with the original and merge changes in either direction.',
  loading: 'Loading…',
  upToDate: 'Up to date',
  lastSynced: (when: string) => `Last synced ${when}`,
  neverSynced: 'Not synced with the original yet',
  detached: 'The original collection is no longer available.',
  rootDeleted: "This fork's folder was deleted; it can't be merged.",
  rateLimited: 'Too many requests, try again in a minute.',
  direction: 'Direction',
  fromSource: 'Pull updates from the original',
  toSource: 'Merge this fork into the original',
  needSourceEdit: 'You need edit access to the original to merge back.',
  offline: "You're offline. Reconnect to pull or merge.",
  planReadOnly: 'This workspace is read-only because of your plan.',
  preview: 'Review changes',
  previewing: 'Checking…',
  refresh: 'Refresh preview',
  nothing: 'Nothing to merge. Both sides are the same.',
  merge: 'Merge',
  merging: 'Merging…',
  cancel: 'Cancel',
  close: 'Close',
  conflictsLeft: (n: number) => `Choose Fork or Source for ${n} conflict${n === 1 ? '' : 's'} to continue.`,
  pickFork: 'Fork',
  pickSource: 'Source',
  mergeFailed: "Couldn't merge. Nothing was changed.",
  merged: (n: number) => `Merged ${n} change${n === 1 ? '' : 's'}.`,
  tooLarge: `This merge changes more than ${MERGE_MAX_ROWS} items. Merge a subfolder instead.`,
  pickSubfolder: 'Merge a subfolder',
  wholeCollection: 'Whole collection',
  scopedTo: (name: string) => `Merging only "${name}"`,
  directItems: 'Items directly in this folder',
  changesCount: (n: number) => `${n} change${n === 1 ? '' : 's'}`,
  unknownResult: "The merge may or may not have finished. Refresh the preview to see what is left.",
  stale: 'Something changed since this preview. Nothing was merged.',
  refused: 'Some changes are not allowed, so nothing was merged:',
  pending: "Your unsaved changes couldn't be sent first. Wait for the sync and try again.",
  diffLoading: 'Loading values…',
  diffError: "Couldn't load these values. Try again.",
  tryAgain: 'Try again',
  rowCapNote: `Showing the first ${MERGE_MAX_ROWS} items.`,
} as const;

/** Section order of the review list. */
export type MergeSection = 'conflicts' | 'added' | 'changed' | 'deleted';
export const SECTION_LABEL: Record<MergeSection, string> = {
  conflicts: 'Conflicts',
  added: 'Added',
  changed: 'Changed',
  deleted: 'Deleted',
};
const SECTION_ORDER: MergeSection[] = ['conflicts', 'added', 'changed', 'deleted'];

export function sectionOf(row: Pick<PreviewRow, 'status' | 'conflicts'>): MergeSection {
  if (row.conflicts.length > 0) return 'conflicts';
  return row.status === 'conflict' ? 'changed' : row.status;
}

/** Flat virtual-list entries: a header per non-empty section, then its rows. */
export type FlatEntry =
  | { kind: 'header'; section: MergeSection; count: number; key: string }
  | { kind: 'row'; row: PreviewRow; section: MergeSection; key: string };

/** Rows of a preview bounded to the server cap, grouped by section in a stable order. */
export function flattenPreview(rows: readonly PreviewRow[]): FlatEntry[] {
  const buckets = new Map<MergeSection, PreviewRow[]>();
  for (const row of rows.slice(0, MERGE_MAX_ROWS)) {
    const s = sectionOf(row);
    const list = buckets.get(s);
    if (list) list.push(row);
    else buckets.set(s, [row]);
  }
  const out: FlatEntry[] = [];
  for (const s of SECTION_ORDER) {
    const list = buckets.get(s);
    if (!list?.length) continue;
    out.push({ kind: 'header', section: s, count: list.length, key: `h:${s}` });
    for (const row of list) out.push({ kind: 'row', row, section: s, key: `r:${row.rowId}` });
  }
  return out;
}

export function pickKey(rowId: string, group: string): string {
  return `${rowId}\u0000${group}`;
}

export type Picks = ReadonlyMap<string, ForkPick>;

/** Conflict groups that still have no pick. */
export function unresolvedCount(rows: readonly PreviewRow[], picks: Picks): number {
  let n = 0;
  for (const row of rows) for (const g of row.conflicts) if (!picks.has(pickKey(row.rowId, g))) n += 1;
  return n;
}

/** Merge is enabled only when there is something to merge and every conflict group has a pick. */
export function canMerge(rows: readonly PreviewRow[], picks: Picks): boolean {
  return rows.length > 0 && unresolvedCount(rows, picks) === 0;
}

/** Wire resolutions for the merge call, only for groups that are conflicts in this preview. */
export function resolutionsFor(rows: readonly PreviewRow[], picks: Picks): ForkResolution[] {
  const out: ForkResolution[] = [];
  for (const row of rows) {
    for (const group of row.conflicts) {
      const pick = picks.get(pickKey(row.rowId, group));
      if (pick) out.push({ rowId: row.rowId, group, pick });
    }
  }
  return out;
}

/** Sets one pick (picks are explicit; there is no default). */
export function withPick(picks: Picks, rowId: string, group: string, pick: ForkPick): Map<string, ForkPick> {
  const next = new Map(picks);
  next.set(pickKey(rowId, group), pick);
  return next;
}

/** "Pick Fork for every conflict" / Source: bulk choice for the current rows. */
export function withAllPicks(rows: readonly PreviewRow[], picks: Picks, pick: ForkPick): Map<string, ForkPick> {
  const next = new Map(picks);
  for (const row of rows) for (const g of row.conflicts) next.set(pickKey(row.rowId, g), pick);
  return next;
}

export function statusLine(s: Pick<ForkStatus, 'behind' | 'ahead' | 'detached'>): string {
  if (s.detached) return FORK_COPY.detached;
  const parts: string[] = [];
  if (s.behind) parts.push(`Behind by ${s.behind} change${s.behind === 1 ? '' : 's'}`);
  if (s.ahead) parts.push(`Ahead by ${s.ahead} change${s.ahead === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(', ') : FORK_COPY.upToDate;
}

/** Which directions the user may run: toSource needs EDITOR+ on the source. */
export function directionAllowed(direction: ForkDirection, sourceRole: string | null | undefined, sourceKnown: boolean): boolean {
  if (direction === 'fromSource') return true;
  if (!sourceKnown) return false;
  return sourceRole === 'OWNER' || sourceRole === 'EDITOR' || sourceRole == null;
}

export interface TargetWorkspace {
  id: string;
  name: string;
  role?: string | null;
  ownerTeamId?: string | null;
  localOnly?: boolean;
  planReadOnly?: boolean | null;
}

/**
 * Team workspaces the user can fork into: not the source, a real team
 * workspace (never personal), EDITOR or OWNER, not read-only by plan. The
 * server still checks the company and the plan; the list just keeps the
 * obvious wrong choices out.
 */
export function forkTargets(workspaces: readonly TargetWorkspace[], sourceWorkspaceId: string): TargetWorkspace[] {
  return workspaces
    .filter(
      (w) =>
        w.id !== sourceWorkspaceId &&
        w.ownerTeamId != null &&
        !w.localOnly &&
        !w.planReadOnly &&
        (w.role === 'OWNER' || w.role === 'EDITOR'),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Error code -> text for the fork dialog. */
export function forkErrorText(code: ForkErrorCode): string {
  switch (code) {
    case 'OFFLINE':
      return "You're offline. Reconnect to fork.";
    case 'SIGNED_OUT':
      return 'Sign in to fork collections.';
    case 'PLAN_LIMIT':
      return FORK_COPY.businessOnly;
    case 'PLAN_READ_ONLY':
      return FORK_COPY.planReadOnly;
    case 'FORK_CAP':
      return 'This workspace already has 20 forks. Remove one first.';
    case 'TOO_LARGE_TO_FORK':
      return 'This collection has more than 2,000 items. Fork a subfolder instead.';
    case 'WRONG_COMPANY':
      return 'You can only fork into a workspace of the same company.';
    case 'FORBIDDEN':
      return 'You need edit access to the target workspace.';
    case 'NOT_FOUND':
      return FORK_COPY.detached;
    case 'ROOT_DELETED':
      return FORK_COPY.rootDeleted;
    case 'UNSUPPORTED':
      return 'This server does not support forks yet.';
    case 'RATE_LIMITED':
      return FORK_COPY.rateLimited;
    case 'PENDING_EDITS':
      return FORK_COPY.pending;
    default:
      return FORK_COPY.forkFailed;
  }
}

/** Error code -> text for the preview and merge steps. */
export function mergeErrorText(code: ForkErrorCode): string {
  switch (code) {
    case 'MERGE_STALE':
      return FORK_COPY.stale;
    case 'MERGE_TOO_LARGE':
      return FORK_COPY.tooLarge;
    case 'UNRESOLVED':
      return 'Choose Fork or Source for every conflict.';
    case 'REFUSED':
      return FORK_COPY.refused;
    case 'OFFLINE':
      return FORK_COPY.offline;
    case 'PLAN_READ_ONLY':
      return FORK_COPY.planReadOnly;
    case 'PLAN_LIMIT':
      return FORK_COPY.businessOnly;
    case 'FORBIDDEN':
      return FORK_COPY.needSourceEdit;
    case 'NOT_FOUND':
      return FORK_COPY.detached;
    case 'ROOT_DELETED':
      return FORK_COPY.rootDeleted;
    case 'PENDING_EDITS':
      return FORK_COPY.pending;
    case 'SIGNED_OUT':
      return 'Sign in to merge.';
    case 'RATE_LIMITED':
      return FORK_COPY.rateLimited;
    default:
      return FORK_COPY.mergeFailed;
  }
}

/** Codes after which the preview must be re-fetched before another merge. */
export function needsRefresh(code: ForkErrorCode): boolean {
  return code === 'MERGE_STALE';
}

/** A refusal for one row, in words ("Folder is locked for you", plan cap, ...). */
export function refusalText(r: { reason?: string; table?: string; limit?: string; max?: number }): string {
  const reason = `${r.reason ?? ''} ${r.limit ?? ''}`.toLowerCase();
  if (reason.includes('lock') || reason.includes('acl') || reason.includes('folder')) return 'The folder is locked for editing by you.';
  if (r.limit || reason.includes('limit') || reason.includes('cap') || reason.includes('plan')) {
    return typeof r.max === 'number' ? `Over a plan limit (${r.max}).` : 'Over a plan limit.';
  }
  return 'Not allowed.';
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Group name of a delete-versus-change conflict (same as the server's). */
export const ROW_GROUP = '_row';

/**
 * Turns the two values of one conflict group into the F4 diff blocks
 * (before = source, after = fork). The server sends each group's columns as
 * a record (address = url + params), so the F4 field blocks apply directly.
 * `_row` (delete versus change) is a sentence naming the side that deleted it.
 */
export function conflictBlocks(
  diff: ForkRowDiff,
  group: string,
  nameOf: (id: string) => string | undefined = () => undefined,
): DiffBlock[] {
  if (group === ROW_GROUP) {
    const text =
      diff.deletedOn === 'source'
        ? 'Deleted in the source, changed in the fork.'
        : diff.deletedOn === 'fork'
          ? 'Deleted in the fork, changed in the source.'
          : 'Deleted on one side, changed on the other.';
    return [{ kind: 'note', field: ROW_GROUP, label: 'Item', text }];
  }
  const pair = diff.groups?.find((g) => g.group === group);
  if (!pair) return [];
  const before = isPlainObject(pair.source) ? pair.source : {};
  const after = isPlainObject(pair.fork) ? pair.fork : {};
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return diffBlocks(fields, { before, after }, [], nameOf);
}

/** Human label of a group name (`place` is "where it lives"). */
export function groupLabel(group: string): string {
  if (group === 'place') return 'Location';
  if (group === ROW_GROUP) return 'Deleted on one side';
  return group.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

export { parseRefused, parseSubfolders } from './fork-refused';

// ─────────────────────────────────────────────────────────
// Windowing of the review list (<= 500 rows, one row expanded at a time)
// ─────────────────────────────────────────────────────────

export const ROW_HEIGHT = 40;
export const HEADER_HEIGHT = 28;

export interface ListLayout {
  /** Top offset of each entry. */
  tops: number[];
  heights: number[];
  total: number;
}

/** Heights are fixed except the one expanded row (its detail height is measured). */
export function layoutEntries(entries: readonly FlatEntry[], expandedKey: string | null, detailHeight: number): ListLayout {
  const tops: number[] = [];
  const heights: number[] = [];
  let y = 0;
  for (const e of entries) {
    const h = e.kind === 'header' ? HEADER_HEIGHT : ROW_HEIGHT + (e.key === expandedKey ? Math.max(0, detailHeight) : 0);
    tops.push(y);
    heights.push(h);
    y += h;
  }
  return { tops, heights, total: y };
}

/** Half-open index range of entries to render for a scroll position. */
export function visibleRange(layout: ListLayout, scrollTop: number, viewHeight: number, overscan = 6): [number, number] {
  const n = layout.tops.length;
  if (n === 0) return [0, 0];
  const bottom = scrollTop + viewHeight;
  let start = 0;
  while (start < n && layout.tops[start]! + layout.heights[start]! <= scrollTop) start += 1;
  let end = start;
  while (end < n && layout.tops[end]! < bottom) end += 1;
  return [Math.max(0, start - overscan), Math.min(n, end + overscan)];
}
