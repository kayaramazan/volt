// Per-request "draft" state — user edits before pressing Save.
//
// We keep the saved version in TanStack Query cache (server of truth = local DB),
// and overlay user keystrokes on top in this store. The tab title shows a •
// when draft differs from saved.

import { create } from 'zustand';

import { releaseAllResponseBodies, releaseResponseBody } from '@/lib/response-body';

export interface RequestDraft {
  name: string;
  method: string;
  url: string;
  headers: unknown[];
  queryParams: unknown[];
  bodyType: string;
  body: unknown;
  auth: unknown;
  preRequestScript: string;
  postResponseScript: string;
}

/**
 * True when the draft differs from the saved row. Mirrors the comparison in
 * RequestEditor so the tab strip's • and the Save button always agree.
 * `saved` is the row from the ['request', id] query (or undefined while
 * loading — treated as clean).
 */
export function isDraftDirty(draft: RequestDraft | undefined, saved: unknown, requestId?: string): boolean {
  if (!draft || !saved || typeof saved !== 'object') return false;
  // The editor normalises the saved row when it builds the draft (URL query
  // merged into Params rows, defaults filled in), so comparing against the raw
  // row reports phantom edits. Prefer the normalised snapshot it recorded.
  // Both must differ: the baseline lags one render behind right after a save.
  const baseline = requestId ? draftBaselines.get(requestId) : undefined;
  if (baseline !== undefined && JSON.stringify(draft) === baseline) return false;
  const s = saved as Partial<RequestDraft> & { bodyType?: string; pathVariables?: unknown };
  return (
    s.name !== draft.name ||
    s.method !== draft.method ||
    s.url !== draft.url ||
    JSON.stringify(s.headers) !== JSON.stringify(draft.headers) ||
    JSON.stringify(s.queryParams) !== JSON.stringify(draft.queryParams) ||
    JSON.stringify(s.pathVariables ?? []) !==
      JSON.stringify((draft as { pathVariables?: unknown }).pathVariables ?? []) ||
    (s.bodyType ?? '') !== draft.bodyType ||
    JSON.stringify(s.body) !== JSON.stringify(draft.body) ||
    JSON.stringify(s.auth) !== JSON.stringify(draft.auth) ||
    (s.preRequestScript ?? '') !== draft.preRequestScript ||
    (s.postResponseScript ?? '') !== draft.postResponseScript
  );
}

/**
 * Draft fields in the sync merge's field groups (electron/core/db/request-merge.ts):
 * URL, params and path variables move together, as do body type and body.
 */
const DRAFT_GROUPS: ReadonlyArray<readonly string[]> = [
  ['name'],
  ['method'],
  ['url', 'queryParams', 'pathVariables'],
  ['headers'],
  ['bodyType', 'body'],
  ['auth'],
  ['preRequestScript'],
  ['postResponseScript'],
];

/**
 * A saved row changed under a draft with unsaved edits (F4-04 merge or a
 * teammate's pull). Groups the user did not touch since `baseline` take the
 * new saved value, so a later Save does not write back the values the merge
 * replaced (F4-review DS3); edited groups keep the draft. `overlap` = a group
 * both the user and the new row changed: the editor asks which to keep.
 */
export function rebaseDraft<T extends object>(
  draft: T,
  baseline: object,
  next: object,
): { draft: T; overlap: boolean } {
  const d = draft as Record<string, unknown>;
  const b = baseline as Record<string, unknown>;
  const n = next as Record<string, unknown>;
  const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  const out: Record<string, unknown> = { ...d };
  let overlap = false;
  for (const group of DRAFT_GROUPS) {
    const edited = group.some((k) => !same(d[k], b[k]));
    const remote = group.some((k) => !same(n[k], b[k]));
    if (!edited) {
      for (const k of group) if (k in n) out[k] = n[k];
    } else if (remote && group.some((k) => !same(d[k], n[k]))) {
      overlap = true;
    }
  }
  return { draft: out as T, overlap };
}

/**
 * Per-request snapshot (JSON) of the draft as built from the last saved row
 * the editor showed. Tells "the user edited this" apart from "a teammate
 * changed the row" and from normalisation differences. Module-level so it
 * survives tab switches; entries are dropped with the request's draft.
 */
export const draftBaselines = new Map<string, string>();

interface DraftState {
  drafts: Map<string, RequestDraft>;
  /** Maps requestId → in-flight send identifier (so we can cancel) */
  inFlight: Map<string, string>;
  /**
   * Most recent response per request, in-memory only (history persists).
   * Metadata only (F0.5 P-02): the body stays in main, keyed by
   * `responseId`. Mutated in place; select one entry
   * (`s.lastResponses.get(id)`) or `responsesVersion` to re-render on change.
   */
  lastResponses: Map<string, unknown>;
  /** Bumped on every lastResponses change. */
  responsesVersion: number;

  setDraft: (id: string, draft: RequestDraft) => void;
  patchDraft: (id: string, patch: Partial<RequestDraft>) => void;
  clearDraft: (id: string) => void;
  /** Drop the draft AND cached response for a request (tab closed / deleted). */
  forgetRequest: (id: string) => void;
  /** Drop every draft + cached response (used when switching workspace). */
  clearAll: () => void;
  setInFlight: (id: string, sendId: string | null) => void;
  setLastResponse: (id: string, response: unknown) => void;
}

export const useDrafts = create<DraftState>((set) => ({
  drafts: new Map(),
  inFlight: new Map(),
  lastResponses: new Map(),
  responsesVersion: 0,

  setDraft: (id, draft) =>
    set((s) => {
      const next = new Map(s.drafts);
      next.set(id, draft);
      return { drafts: next };
    }),
  patchDraft: (id, patch) =>
    set((s) => {
      const next = new Map(s.drafts);
      const existing = next.get(id);
      if (!existing) return s;
      next.set(id, { ...existing, ...patch });
      return { drafts: next };
    }),
  clearDraft: (id) =>
    set((s) => {
      const next = new Map(s.drafts);
      next.delete(id);
      return { drafts: next };
    }),
  forgetRequest: (id) =>
    set((s) => {
      const drafts = new Map(s.drafts);
      drafts.delete(id);
      draftBaselines.delete(id);
      const prev = s.lastResponses.get(id);
      if (!s.lastResponses.delete(id)) return { drafts };
      releaseResponseBody(responseIdOf(prev));
      return { drafts, responsesVersion: s.responsesVersion + 1 };
    }),
  clearAll: () => {
    releaseAllResponseBodies();
    draftBaselines.clear();
    set((s) => ({ drafts: new Map(), lastResponses: new Map(), responsesVersion: s.responsesVersion + 1 }));
  },
  setInFlight: (id, sendId) =>
    set((s) => {
      const next = new Map(s.inFlight);
      if (sendId === null) next.delete(id);
      else next.set(id, sendId);
      return { inFlight: next };
    }),
  // No Map copy per response: set in place and bump the version. The
  // replaced response's body is released in main (nothing can show it again).
  setLastResponse: (id, response) =>
    set((s) => {
      const prevId = responseIdOf(s.lastResponses.get(id));
      if (prevId && prevId !== responseIdOf(response)) releaseResponseBody(prevId);
      s.lastResponses.set(id, response);
      return { responsesVersion: s.responsesVersion + 1 };
    }),
}));

function responseIdOf(r: unknown): string | null {
  const id = (r as { responseId?: unknown } | null | undefined)?.responseId;
  return typeof id === 'string' ? id : null;
}
