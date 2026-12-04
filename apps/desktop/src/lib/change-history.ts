// F4-02/F4-03/F4-04 change history: pure helpers and copy for the history
// panel, the "Last edited by" line and the "Merged" toast
// (docs/decisions/F4-ui.md). No React, no timers: relative times are
// computed when a row renders, never ticked.

// ─────────────────────────────────────────────────────────
// Server shapes (GET /api/sync/history, /history/entry; F4.md "F4-02")
// ─────────────────────────────────────────────────────────

export type HistoryTable = 'request' | 'collection';
export type HistoryOp = 'create' | 'update' | 'delete' | 'restore';

export interface HistoryActor {
  id: string;
  name: string;
}

export interface HistoryEntry {
  revision: string;
  op: HistoryOp | string;
  fields: string[];
  omitted?: string[];
  actor: HistoryActor | null;
  at: string;
}

export interface HistoryPage {
  lastEditedBy?: HistoryActor | null;
  lastEditedAt?: string | null;
  entries: HistoryEntry[];
  nextCursor: string | null;
  /** Plan retention in days (absent from a server that predates it). */
  retentionDays?: number | null;
  /** Plan of the account that bills the workspace, and its kind. */
  plan?: string;
  accountKind?: 'user' | 'org' | 'team';
}

export interface EntryDiff {
  entry?: HistoryEntry;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  /** Paths like 'before.body' cut to the first 20 KB of their JSON text (the value is that string). */
  truncated?: string[];
  /** Fields whose value is not stored (size cap or flip-to-secret purge). */
  unavailable?: string[];
}

export type HistoryErrorCode = 'SIGNED_OUT' | 'OFFLINE' | 'UNSUPPORTED' | 'NOT_FOUND' | 'FORBIDDEN' | 'ABORTED' | 'ERROR';
export type HistoryResult<T> = { ok: true; data: T } | { ok: false; code: HistoryErrorCode; status?: number };

export type RestoreErrorCode =
  | 'SIGNED_OUT'
  | 'OFFLINE'
  | 'VIEWER'
  | 'PLAN_READ_ONLY'
  | 'PLAN_LIMIT'
  | 'CONFLICT'
  | 'UNAVAILABLE'
  | 'UNSUPPORTED'
  | 'PENDING_EDITS'
  | 'ERROR';
export type RestoreResult = { ok: true } | { ok: false; code: RestoreErrorCode; message?: string };

/** Desktop-only `window.volt.changeHistory` call (electron/core/history.ts, engine restore). */
export type ChangeHistoryCall =
  | { op: 'list'; key: string; workspaceId: string; table: HistoryTable; rowId: string; cursor?: string | null }
  | { op: 'entry'; key: string; workspaceId: string; table: HistoryTable; rowId: string; revision: string; full?: boolean }
  | { op: 'abort'; key: string }
  | { op: 'restore'; workspaceId: string; table: HistoryTable; rowId: string; asOf: string };

// ─────────────────────────────────────────────────────────
// Limits (F4 user decisions 4)
// ─────────────────────────────────────────────────────────

export const HISTORY_PAGE_SIZE = 50;
/** Rows held in memory while the panel is open (10 pages). */
export const HISTORY_MAX_ROWS = 500;
/** Body / code fields are cut here in the diff view until "Show all". */
export const DIFF_BODY_CAP_BYTES = 20 * 1024;
/** Header / param rows shown before "Show all". */
export const DIFF_MAX_KEYS = 20;

// ─────────────────────────────────────────────────────────
// Relative time ("3 min ago"), computed once per render
// ─────────────────────────────────────────────────────────

export function relativeAgo(atMs: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - atMs) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return d === 1 ? 'yesterday' : `${d} days ago`;
  return new Date(atMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Absolute time for the `title` tooltip: "Dec 3, 2026, 14:05". */
export function absoluteTime(atMs: number): string {
  return new Date(atMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toMs(at: string | number | null | undefined): number | null {
  if (typeof at === 'number') return Number.isFinite(at) ? at : null;
  if (!at) return null;
  const t = Date.parse(at);
  return Number.isNaN(t) ? null : t;
}

// ─────────────────────────────────────────────────────────
// "Last edited by"
// ─────────────────────────────────────────────────────────

export interface EditMeta {
  updatedBy?: string | null;
  updatedByName?: string | null;
  editedAt?: number | null;
}

/** Display name of an editor: "you" for the signed-in user. */
export function editorName(by: string | null | undefined, byName: string | null | undefined, meId: string | null | undefined): string {
  if (by && meId && by === meId) return 'you';
  return byName?.trim() || 'a teammate';
}

/**
 * `Last edited by Ayse · 3 min ago` (or null: never synced, or signed out).
 * `name` and `time` are separate so the name part alone can truncate.
 */
export function lastEditedParts(
  meta: EditMeta | null | undefined,
  meId: string | null | undefined,
  signedIn: boolean,
  now = Date.now(),
): { name: string; time: string; title: string; text: string } | null {
  if (!signedIn || !meta) return null;
  const at = toMs(meta.editedAt ?? null);
  if (at === null || !meta.updatedBy) return null;
  const name = editorName(meta.updatedBy, meta.updatedByName, meId);
  const time = relativeAgo(at, now);
  return { name, time, title: absoluteTime(at), text: `Last edited by ${name} · ${time}` };
}

// ─────────────────────────────────────────────────────────
// Entry rows
// ─────────────────────────────────────────────────────────

const FIELD_LABEL: Record<string, string> = {
  name: 'Name',
  method: 'Method',
  url: 'URL',
  queryParams: 'Params',
  pathVariables: 'Path variables',
  headers: 'Headers',
  bodyType: 'Body',
  body: 'Body',
  auth: 'Auth',
  preRequestScript: 'Pre-request script',
  postResponseScript: 'Post-response script',
  description: 'Documentation',
  examples: 'Examples',
  collectionId: 'Folder',
  parentId: 'Folder',
  sortOrder: 'Order',
  variables: 'Variables',
  mocks: 'Mocks',
};

export function fieldLabel(field: string): string {
  return FIELD_LABEL[field] ?? field;
}

/** Field labels of an entry, deduplicated (bodyType + body = "Body"), order kept. */
export function fieldLabels(fields: readonly string[]): string[] {
  const out: string[] = [];
  for (const f of fields) {
    const l = fieldLabel(f);
    if (!out.includes(l)) out.push(l);
  }
  return out;
}

export const RECREATED_TEXT = 'Restored (re-created after delete)';

/**
 * An undelete arrives as op 'create' that carries previous values (F4-review.md
 * deviation 2). The list has no values, so a 'create' that has any older entry,
 * loaded or behind nextCursor, is a re-create: a fresh row's create is its
 * oldest entry.
 */
export function isRecreate(entries: ReadonlyArray<Pick<HistoryEntry, 'op'>>, index: number, hasMore: boolean): boolean {
  if (entries[index]?.op !== 'create') return false;
  return index < entries.length - 1 || hasMore;
}

/**
 * Row summary (F4-ui.md §3). The list carries no values (F4.md), so a rename
 * or move says what happened; the expanded diff shows the old and new value.
 */
export function entrySummary(e: Pick<HistoryEntry, 'op' | 'fields'>, recreated = false): string {
  if (e.op === 'create') return recreated ? RECREATED_TEXT : 'Created';
  if (e.op === 'delete') return 'Deleted';
  if (e.op === 'restore') return 'Restored an earlier version';
  const fields = e.fields.filter((f) => f !== 'sortOrder');
  if (fields.length === 0) return e.fields.includes('sortOrder') ? 'Reordered' : 'Edited';
  if (fields.length === 1 && fields[0] === 'name') return 'Renamed';
  if (fields.every((f) => f === 'collectionId' || f === 'parentId')) return 'Moved to another folder';
  const labels = fieldLabels(fields);
  if (labels.length <= 3) return `Edited ${labels.join(', ')}`;
  return `Edited ${labels.slice(0, 3).join(', ')} and ${labels.length - 3} more`;
}

export function actorName(actor: HistoryActor | null, meId: string | null | undefined): string {
  if (!actor) return 'Deleted user';
  return editorName(actor.id, actor.name, meId);
}

// ─────────────────────────────────────────────────────────
// Paging (bounded, component state only)
// ─────────────────────────────────────────────────────────

export interface PagerState {
  entries: HistoryEntry[];
  /** Account plan and kind from the page ("Keep history longer" for personal Free/Pro). */
  plan?: string;
  accountKind?: string;
  nextCursor: string | null;
  /** The first page arrived (the list shows rows, empty or retention line). */
  loaded: boolean;
  /** Stopped at HISTORY_MAX_ROWS: no further Load more. */
  capped: boolean;
  retentionDays: number | null;
}

export const EMPTY_PAGER: PagerState = { entries: [], nextCursor: null, loaded: false, capped: false, retentionDays: null };

/** Append a page; duplicates (same revision) are skipped; never more than HISTORY_MAX_ROWS rows. */
export function addPage(state: PagerState, page: HistoryPage): PagerState {
  const seen = new Set(state.entries.map((e) => e.revision));
  const fresh = (page.entries ?? []).filter((e) => !seen.has(e.revision));
  const room = HISTORY_MAX_ROWS - state.entries.length;
  const entries = room > 0 ? [...state.entries, ...fresh.slice(0, room)] : state.entries;
  const capped = entries.length >= HISTORY_MAX_ROWS && (fresh.length > room || !!page.nextCursor);
  return {
    entries,
    nextCursor: capped ? null : (page.nextCursor ?? null),
    loaded: true,
    capped,
    retentionDays: typeof page.retentionDays === 'number' ? page.retentionDays : state.retentionDays,
    plan: page.plan ?? state.plan,
    accountKind: page.accountKind ?? state.accountKind,
  };
}

/** "Keep history longer" (F4-ui.md §5): personal Free and Pro only; its tooltip names the F8 entry. */
export function keepLongerTitle(state: Pick<PagerState, 'plan' | 'accountKind'>): string | null {
  if (state.accountKind !== 'user') return null;
  if (state.plan === 'FREE') return 'Upgrade in browser';
  if (state.plan === 'PRO') return 'Manage plan in browser';
  return null;
}

/**
 * Newer entries from a first-page refetch (data:changed while open, or after
 * a restore) go on top; the list stays within HISTORY_MAX_ROWS by dropping
 * the oldest rows, which then marks it capped (no Load more past the bound).
 */
export function prependFresh(state: PagerState, page: HistoryPage): PagerState {
  if (!state.loaded) return addPage(state, page);
  const top = state.entries[0]?.revision;
  const topN = top !== undefined ? BigInt(top) : -1n;
  const fresh = (page.entries ?? []).filter((e) => BigInt(e.revision) > topN);
  const retentionDays = typeof page.retentionDays === 'number' ? page.retentionDays : state.retentionDays;
  if (fresh.length === 0) return retentionDays === state.retentionDays ? state : { ...state, retentionDays };
  // A gap (more new rows than one page holds): start over from this page.
  if (top !== undefined && page.nextCursor && fresh.length === page.entries.length) {
    return addPage(EMPTY_PAGER, page);
  }
  const all = [...fresh, ...state.entries];
  const over = all.length > HISTORY_MAX_ROWS;
  return {
    ...state,
    entries: over ? all.slice(0, HISTORY_MAX_ROWS) : all,
    nextCursor: over ? null : state.nextCursor,
    capped: state.capped || over,
    retentionDays,
  };
}

/** Show "Load more" only while the server has more and the bound is not reached. */
export function canLoadMore(state: PagerState): boolean {
  return state.loaded && !!state.nextCursor && !state.capped && state.entries.length < HISTORY_MAX_ROWS;
}

/** The retention line shows once the last page is loaded (or the bound is reached). */
export function showRetention(state: PagerState): boolean {
  return state.loaded && (!state.nextCursor || state.capped);
}

export function retentionText(days: number): string {
  return `History is kept for ${days} days on your plan.`;
}

// ─────────────────────────────────────────────────────────
// List states (F4-ui.md §5)
// ─────────────────────────────────────────────────────────

export const HISTORY_COPY = {
  loading: 'Loading history…',
  empty: 'No changes yet. Edits will show up here.',
  error: "Couldn't load history.",
  unsupported: "This server doesn't keep change history.",
  offline: 'History needs an internet connection.',
  signedOut: 'Sign in to see the change history.',
  notFound: 'This item is no longer available.',
} as const;

export function listErrorText(code: HistoryErrorCode): string {
  switch (code) {
    case 'OFFLINE':
      return HISTORY_COPY.offline;
    case 'UNSUPPORTED':
      return HISTORY_COPY.unsupported;
    case 'SIGNED_OUT':
      return HISTORY_COPY.signedOut;
    case 'NOT_FOUND':
    case 'FORBIDDEN':
      return HISTORY_COPY.notFound;
    default:
      return HISTORY_COPY.error;
  }
}

/** Old server or signed out: "Try again" would not help. */
export function listErrorRetryable(code: HistoryErrorCode): boolean {
  return code === 'OFFLINE' || code === 'ERROR';
}

// ─────────────────────────────────────────────────────────
// Restore (F4-03)
// ─────────────────────────────────────────────────────────

export const VIEWER_RESTORE_TEXT = "Viewers can't restore versions.";
export const PLAN_RESTORE_TEXT = 'This workspace is read-only because of your plan.';
export const OFFLINE_RESTORE_TEXT = 'Connect to the internet to restore.';

export type RestoreGate = { kind: 'allowed' } | { kind: 'viewer' } | { kind: 'disabled'; text: string };

/** What the expanded row shows instead of (or on) the Restore button. */
export function restoreGate(ws: { role?: string | null; planReadOnly?: boolean | null; localOnly?: boolean } | undefined, offline: boolean): RestoreGate {
  if (!ws || ws.role === 'VIEWER') return { kind: 'viewer' };
  if (ws.planReadOnly) return { kind: 'disabled', text: PLAN_RESTORE_TEXT };
  if (offline) return { kind: 'disabled', text: OFFLINE_RESTORE_TEXT };
  return { kind: 'allowed' };
}

export const RESTORE_BODY = 'This replaces the current version. The current version stays in the history, so you can undo this.';
export const RESTORE_UNSAVED = 'Your unsaved changes in this tab will be lost.';

export function restoreErrorText(code: RestoreErrorCode, message?: string): string {
  switch (code) {
    case 'PLAN_READ_ONLY':
      return PLAN_RESTORE_TEXT;
    case 'VIEWER':
      return VIEWER_RESTORE_TEXT;
    case 'OFFLINE':
      return OFFLINE_RESTORE_TEXT;
    case 'CONFLICT':
      return 'This item changed while you were restoring. Refresh and try again.';
    case 'PLAN_LIMIT':
      return message?.trim() || "Couldn't restore: your plan's limit is reached.";
    case 'UNAVAILABLE':
      return 'This version is no longer available to restore.';
    case 'PENDING_EDITS':
      return "Your own changes to this item haven't synced yet. Try again in a moment.";
    case 'UNSUPPORTED':
      return HISTORY_COPY.unsupported;
    default:
      return "Couldn't restore this version. Try again.";
  }
}

// ─────────────────────────────────────────────────────────
// Diff blocks (F4-ui.md §3)
// ─────────────────────────────────────────────────────────

export const SECRET_TEXT = 'Hidden (secret)';

export type KeyedMark = '+' | '-' | '~';
export interface KeyedRow {
  mark: KeyedMark;
  key: string;
  /** "old -> new" for `~`, the value for `+` / `-`. */
  text: string;
}

export type DiffBlock =
  | { kind: 'scalar'; field: string; label: string; before?: string; after?: string }
  | { kind: 'keyed'; field: string; label: string; rows: KeyedRow[] }
  | { kind: 'code'; field: string; label: string; language: 'json' | 'text'; before?: string; after?: string; truncated?: boolean }
  | { kind: 'note'; field: string; label: string; text: string; cut?: boolean };

const KEYED_FIELDS = new Set(['headers', 'queryParams', 'pathVariables', 'variables']);
const CODE_FIELDS = new Set(['body', 'preRequestScript', 'postResponseScript', 'description']);
const COUNT_FIELDS = new Set(['examples', 'mocks']);

interface KvRow {
  key?: unknown;
  value?: unknown;
  enabled?: unknown;
  secret?: unknown;
}

function kvValue(r: KvRow | undefined): string {
  if (!r) return '';
  if (r.secret === true) return SECRET_TEXT;
  return typeof r.value === 'string' ? r.value : r.value == null ? '' : JSON.stringify(r.value);
}

/** Keyed diff of header / param / variable rows: one row per changed key. */
export function keyedRows(before: unknown, after: unknown): KeyedRow[] {
  const toMap = (v: unknown) => {
    const m = new Map<string, KvRow>();
    if (Array.isArray(v)) {
      for (const r of v as KvRow[]) {
        const k = typeof r?.key === 'string' ? r.key : '';
        if (!k && kvValue(r) === '') continue; // blank editor row
        if (!m.has(k)) m.set(k, r);
      }
    }
    return m;
  };
  const b = toMap(before);
  const a = toMap(after);
  const out: KeyedRow[] = [];
  for (const [k, ar] of a) {
    const br = b.get(k);
    if (!br) {
      out.push({ mark: '+', key: k, text: kvValue(ar) });
      continue;
    }
    const bEnabled = br.enabled !== false;
    const aEnabled = ar.enabled !== false;
    const bv = kvValue(br);
    const av = kvValue(ar);
    if (bEnabled !== aEnabled) {
      out.push({ mark: '~', key: k, text: `${bEnabled ? 'enabled' : 'disabled'} -> ${aEnabled ? 'enabled' : 'disabled'}` });
    } else if (bv !== av) {
      out.push({ mark: '~', key: k, text: bv === SECRET_TEXT && av === SECRET_TEXT ? SECRET_TEXT : `${bv} -> ${av}` });
    }
  }
  for (const [k, br] of b) if (!a.has(k)) out.push({ mark: '-', key: k, text: kvValue(br) });
  return out;
}

function scalarText(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (v === null) return '';
  return typeof v === 'string' ? v : JSON.stringify(v);
}

function codeText(field: string, v: unknown): { text: string; language: 'json' | 'text' } | undefined {
  if (v === undefined) return undefined;
  if (field === 'body' && v && typeof v === 'object') {
    // Raw text bodies read best as text; structured ones as JSON.
    const raw = (v as { raw?: unknown }).raw;
    if (typeof raw === 'string' && Object.keys(v).length <= 2) {
      const t = raw.trimStart();
      return { text: raw, language: t.startsWith('{') || t.startsWith('[') ? 'json' : 'text' };
    }
    return { text: JSON.stringify(v, null, 2), language: 'json' };
  }
  return { text: typeof v === 'string' ? v : JSON.stringify(v, null, 2), language: 'text' };
}

function countOf(v: unknown): number {
  return Array.isArray(v) ? v.length : 0;
}

/**
 * One block per changed field, in the entry's field order. `before` is null
 * for a create (only After), `after` null for a delete (only Before). Auth
 * shows only "Auth changed", never values. Omitted fields (too large or
 * purged) say so.
 */
export function diffBlocks(
  fields: readonly string[],
  diff: Pick<EntryDiff, 'before' | 'after' | 'truncated' | 'unavailable'>,
  omitted: readonly string[] = [],
  /** Folder id -> name, for moves ("Moved to <folder>"). */
  folderName: (id: string) => string | undefined = () => undefined,
): DiffBlock[] {
  const out: DiffBlock[] = [];
  const seen = new Set<string>();
  const before = diff.before;
  const after = diff.after;
  const cut = new Set(diff.truncated ?? []);
  const gone = new Set([...omitted, ...(diff.unavailable ?? [])]);
  // A create (no before) or delete (no after) lists every content field.
  if (before === null || after === null) {
    const extra = Object.keys(before ?? after ?? {}).filter((f) => !fields.includes(f));
    fields = [...fields, ...extra];
  }
  for (const field of fields) {
    if (field === 'sortOrder') continue;
    // bodyType is shown with the body block.
    const key = field === 'bodyType' ? 'body' : field;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = fieldLabel(key);
    if (gone.has(field)) {
      out.push({ kind: 'note', field: key, label, text: "This value isn't kept in the history." });
      continue;
    }
    const isCut = cut.has(`before.${key}`) || cut.has(`after.${key}`);
    if (isCut && !CODE_FIELDS.has(key)) {
      // Only the first 20 KB of its JSON came back: "Show all" loads it whole.
      out.push({ kind: 'note', field: key, label, text: 'Large value: use "Show all" to see it.', cut: true });
      continue;
    }
    const b = before ? before[key] : undefined;
    const a = after ? after[key] : undefined;
    if (key === 'auth') {
      out.push({ kind: 'note', field: key, label, text: 'Auth changed' });
    } else if (KEYED_FIELDS.has(key)) {
      out.push({ kind: 'keyed', field: key, label, rows: keyedRows(before ? b : [], after ? a : []) });
    } else if (CODE_FIELDS.has(key)) {
      const bt = before ? codeText(key, b) : undefined;
      const at = after ? codeText(key, a) : undefined;
      const typeChanged =
        key === 'body' && before && after && before.bodyType !== undefined && before.bodyType !== after.bodyType;
      if (typeChanged) {
        out.push({ kind: 'scalar', field: 'bodyType', label: 'Body type', before: scalarText(before.bodyType), after: scalarText(after.bodyType) });
      }
      if (b !== undefined || a !== undefined) {
        out.push({
          kind: 'code',
          field: key,
          label,
          language: at?.language ?? bt?.language ?? 'text',
          before: bt?.text,
          after: at?.text,
          ...(isCut ? { truncated: true } : {}),
        });
      }
    } else if (COUNT_FIELDS.has(key)) {
      const nb = countOf(b);
      const na = countOf(a);
      const unit = key === 'mocks' ? 'mock' : 'example';
      const n = (c: number) => `${c} ${unit}${c === 1 ? '' : 's'}`;
      out.push({
        kind: 'note',
        field: key,
        label,
        text: before && after ? `${n(nb)} -> ${n(na)}` : n(after ? na : nb),
      });
    } else if (key === 'collectionId' || key === 'parentId') {
      const folder = (v: unknown) => (typeof v === 'string' && v ? (folderName(v) ?? 'A deleted folder') : 'Top level');
      out.push({ kind: 'scalar', field: key, label, before: before ? folder(b) : undefined, after: after ? folder(a) : undefined });
    } else {
      out.push({ kind: 'scalar', field: key, label, before: before ? scalarText(b) : undefined, after: after ? scalarText(a) : undefined });
    }
  }
  return out;
}

/** First DIFF_BODY_CAP_BYTES of a text (UTF-16 units approximate bytes; never splits a surrogate pair). */
export function capText(text: string, showAll: boolean): { text: string; truncated: boolean } {
  if (showAll || text.length <= DIFF_BODY_CAP_BYTES) return { text, truncated: false };
  let end = DIFF_BODY_CAP_BYTES;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), truncated: true };
}

// ─────────────────────────────────────────────────────────
// "Merged" toast (F4-04) and the merge conflict record
// ─────────────────────────────────────────────────────────

export interface MergedEvent {
  type: 'sync:merged';
  workspaceId: string;
  count: number;
  requestId: string;
  requestName: string;
  byName: string | null;
}

export function mergedToastText(e: Pick<MergedEvent, 'count' | 'requestName' | 'byName'>): string {
  if (e.count > 1) return `Merged your changes on ${e.count} requests.`;
  const who = e.byName?.trim() ? `${e.byName.trim()}'s` : "a teammate's";
  return `Merged your changes with ${who} edit to "${e.requestName}".`;
}

/** Keys the engine adds to a merge overlap record (queries.ts MERGE_*_KEY). */
const REPLACED_KEY = '_replaced';
const LABEL_KEY = '_label';

/** Field groups of a merge overlap record (the teammate's value our newer edit replaced), else null. */
export function mergeReplacedGroups(previousState: unknown): string[] | null {
  const v = (previousState as Record<string, unknown> | null)?.[REPLACED_KEY];
  return Array.isArray(v) ? v.filter((g): g is string => typeof g === 'string') : null;
}

export function mergeRecordLabel(previousState: unknown): string | null {
  const v = (previousState as Record<string, unknown> | null)?.[LABEL_KEY];
  return typeof v === 'string' && v ? v : null;
}

const GROUP_LABEL: Record<string, string> = {
  name: 'Name',
  method: 'Method',
  address: 'URL',
  headers: 'Headers',
  body: 'Body',
  auth: 'Auth',
  preRequestScript: 'Pre-request script',
  postResponseScript: 'Post-response script',
  description: 'Documentation',
  examples: 'Examples',
};

/** "URL, Headers" for a merge overlap record. */
export function groupLabels(groups: readonly string[]): string {
  return groups.map((g) => GROUP_LABEL[g] ?? g).join(', ');
}

/** previousState without the record's own keys: what "Restore" applies. */
export function stripMergeKeys(previousState: Record<string, unknown>): Record<string, unknown> {
  const { [REPLACED_KEY]: _r, [LABEL_KEY]: _l, ...rest } = previousState;
  return rest;
}

/** A per-open key for main's in-flight map, so closing the panel aborts its request. */
let seq = 0;
export function requestKey(prefix: string): string {
  seq = (seq + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}
