// F6b fork status and merge dialog (docs/decisions/F6-ui.md section 3,
// F6.md "F6-03"). Lazy chunk (App mounts it only while open). One status
// request on open, one preview when "Review changes" is clicked, one diff per
// expanded conflict row (one row open at a time: accordion), one merge. The
// review list is windowed (<= 500 rows, only the visible slice is rendered).
// Closing unmounts the component and aborts every request still running. No
// timer, no polling, no listener.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Loader2, WifiOff } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import { DiffBlockView } from '@/components/history/DiffBlocks';
import { EntryView } from '@/components/plan/PlanUi';
import { useShareUpsell } from '@/hooks/useShare';
import { selectShare, useShare } from '@/stores/share';
import { useWorkspaces } from '@/hooks/useData';
import { useIsOffline } from '@/hooks/useCollab';
import {
  FORK_COPY,
  SECTION_LABEL,
  canMerge,
  conflictBlocks,
  directionAllowed,
  flattenPreview,
  groupLabel,
  layoutEntries,
  mergeErrorText,
  pickKey,
  refusalText,
  resolutionsFor,
  statusLine,
  unresolvedCount,
  visibleRange,
  withAllPicks,
  withPick,
  type FlatEntry,
  type Picks,
} from '@/lib/fork';
import type {
  ForkDirection,
  ForkErrorCode,
  ForkMerged,
  ForkPick,
  ForkPreview,
  ForkRefusal,
  ForkResult,
  ForkSubfolder,
  ForkRowDiff,
  ForkStatus,
  PreviewRow,
} from '@/lib/fork-types';
import { cn, formatRelativeTime } from '@/lib/util';
import { useModals } from '@/stores/modals';
import { toast } from '@/stores/toasts';

/** Visible height of the review list (px). */
const VIEW_HEIGHT = 288;

type StatusState = { kind: 'loading' } | { kind: 'error'; code: ForkErrorCode } | { kind: 'ready'; status: ForkStatus };
type ReviewState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; code: ForkErrorCode; subfolders?: ForkSubfolder[] }
  | { kind: 'ready'; preview: ForkPreview };
type MergeState =
  | { kind: 'idle' }
  | { kind: 'confirm' }
  | { kind: 'busy' }
  | { kind: 'error'; code: ForkErrorCode; refused?: ForkRefusal[]; subfolders?: ForkSubfolder[] };

interface WorkspaceLite {
  id: string;
  name: string;
  role?: string | null;
  planReadOnly?: boolean | null;
}

async function call<T>(input: Parameters<typeof window.volt.fork>[0]): Promise<ForkResult<T>> {
  try {
    return (await window.volt.fork(input)) as ForkResult<T>;
  } catch {
    return { ok: false, code: 'ERROR' };
  }
}

export default function ForkMergeDialog() {
  const { current, close } = useModals();
  if (current.kind !== 'fork-merge') return null;
  return <MergeBody forkId={current.forkId} forkWorkspaceId={current.workspaceId} name={current.name} onClose={close} />;
}

function MergeBody({
  forkId,
  forkWorkspaceId,
  name,
  onClose,
}: {
  forkId: string;
  forkWorkspaceId: string;
  name: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const offline = useIsOffline();
  // `share` present without `forks` = a plan without fork and merge: upsell, no requests.
  const flags = useShare(selectShare(forkWorkspaceId));
  const gated = flags ? !flags.forks : false;
  const upsell = useShareUpsell(forkWorkspaceId, FORK_COPY.adminNote);
  const { data: workspaces } = useWorkspaces();
  const all = useMemo(() => {
    const w = workspaces as { personal?: WorkspaceLite[]; team?: WorkspaceLite[] } | undefined;
    return [...(w?.personal ?? []), ...(w?.team ?? [])];
  }, [workspaces]);

  const keys = useMemo(
    () => ({ status: `fork-status:${forkId}`, preview: `fork-preview:${forkId}`, diff: `fork-diff:${forkId}` }),
    [forkId],
  );
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // Whatever is still running is dropped with the dialog.
      for (const key of Object.values(keys)) void window.volt.fork({ op: 'abort', key }).catch(() => undefined);
    };
  }, [keys]);

  const [status, setStatus] = useState<StatusState>({ kind: 'loading' });
  const [direction, setDirection] = useState<ForkDirection>('fromSource');
  const [review, setReview] = useState<ReviewState>({ kind: 'idle' });
  const [picks, setPicks] = useState<Picks>(new Map());
  const [merge, setMerge] = useState<MergeState>({ kind: 'idle' });
  // "Merge a subfolder": preview, diff and merge are all scoped to this folder.
  const [scope, setScope] = useState<{ id: string; name: string } | null>(null);

  const loadStatus = useCallback(async () => {
    setStatus({ kind: 'loading' });
    const res = await call<ForkStatus>({ op: 'status', key: keys.status, forkId });
    if (!alive.current) return;
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code });
      return;
    }
    setStatus({ kind: 'ready', status: res.data });
    // Behind (or nothing ahead): pull; otherwise the fork has work to send back.
    setDirection(res.data.behind > 0 || res.data.ahead === 0 ? 'fromSource' : 'toSource');
  }, [forkId, keys.status]);

  useEffect(() => {
    if (!gated) void loadStatus();
  }, [loadStatus, gated]);

  const st = status.kind === 'ready' ? status.status : null;
  const detached = !!st && (st.detached || st.sourceWorkspaceId == null);
  const sourceWs = st?.sourceWorkspaceId ? all.find((w) => w.id === st.sourceWorkspaceId) : undefined;
  const forkWs = all.find((w) => w.id === forkWorkspaceId);
  const toSourceOk = directionAllowed('toSource', sourceWs?.role, !!sourceWs) && !sourceWs?.planReadOnly;
  const targetWs = direction === 'toSource' ? sourceWs : forkWs;
  const targetCanEdit = !!targetWs && targetWs.role !== 'VIEWER' && !targetWs.planReadOnly;
  const blockedText = offline
    ? FORK_COPY.offline
    : direction === 'toSource' && !toSourceOk
      ? FORK_COPY.needSourceEdit
      : targetWs?.planReadOnly
        ? FORK_COPY.planReadOnly
        : !targetCanEdit
          ? 'You need edit access to this workspace to merge.'
          : null;

  function changeDirection(next: ForkDirection) {
    if (next === direction) return;
    void call({ op: 'abort', key: keys.preview });
    setDirection(next);
    setReview({ kind: 'idle' });
    setPicks(new Map());
    setMerge({ kind: 'idle' });
  }

  async function loadReview(nextScope: { id: string; name: string } | null = scope) {
    if (!st?.sourceWorkspaceId) return;
    setScope(nextScope);
    setMerge({ kind: 'idle' });
    setPicks(new Map());
    setReview({ kind: 'loading' });
    const res = await call<ForkPreview>({
      op: 'preview',
      key: keys.preview,
      forkId,
      sourceWorkspaceId: st.sourceWorkspaceId,
      forkWorkspaceId,
      direction,
      ...(nextScope ? { scopeCollectionId: nextScope.id } : {}),
    });
    if (!alive.current) return;
    if (!res.ok) {
      if (res.code !== 'ABORTED') setReview({ kind: 'error', code: res.code, ...(res.subfolders ? { subfolders: res.subfolders } : {}) });
      return;
    }
    setReview({ kind: 'ready', preview: res.data });
  }

  async function runMerge() {
    if (review.kind !== 'ready' || !st?.sourceWorkspaceId) return;
    setMerge({ kind: 'busy' });
    const res = await call<ForkMerged>({
      op: 'merge',
      forkId,
      sourceWorkspaceId: st.sourceWorkspaceId,
      forkWorkspaceId,
      direction,
      sourceRevision: review.preview.sourceRevision,
      forkRevision: review.preview.forkRevision,
      resolutions: resolutionsFor(review.preview.rows, picks),
      ...(scope ? { scopeCollectionId: scope.id } : {}),
    });
    if (!alive.current) return;
    if (res.ok) {
      const target = direction === 'toSource' ? st.sourceWorkspaceId : forkWorkspaceId;
      void qc.invalidateQueries({ queryKey: ['collections', target] });
      void qc.invalidateQueries({ queryKey: ['requests', target] });
      const n = (res.data.added ?? 0) + (res.data.changed ?? 0) + (res.data.deleted ?? 0);
      toast.success(FORK_COPY.merged(n || review.preview.rows.length));
      onClose();
      return;
    }
    setMerge({
      kind: 'error',
      code: res.code,
      ...(res.refused ? { refused: res.refused } : {}),
      ...(res.subfolders ? { subfolders: res.subfolders } : {}),
    });
  }

  const rows = review.kind === 'ready' ? review.preview.rows : [];
  const unresolved = unresolvedCount(rows, picks);
  const tooLarge = review.kind === 'ready' && review.preview.tooLarge;
  const busy = merge.kind === 'busy';
  // The fork's own folder is gone: nothing can be merged (status, preview or merge said so).
  const rootDeleted =
    (status.kind === 'error' && status.code === 'ROOT_DELETED') ||
    (review.kind === 'error' && review.code === 'ROOT_DELETED') ||
    (merge.kind === 'error' && merge.code === 'ROOT_DELETED');
  const mergeReady = !rootDeleted && review.kind === 'ready' && !tooLarge && canMerge(rows, picks) && !blockedText && !busy;
  const stale = merge.kind === 'error' && merge.code === 'MERGE_STALE';
  const subfolders: ForkSubfolder[] | null =
    review.kind === 'ready' && tooLarge
      ? (review.preview.subfolders ?? [])
      : review.kind === 'error' && review.code === 'MERGE_TOO_LARGE'
        ? (review.subfolders ?? [])
        : merge.kind === 'error' && merge.code === 'MERGE_TOO_LARGE'
          ? (merge.subfolders ?? [])
          : null;

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()} title={`${FORK_COPY.mergeTitle}: ${name}`} description={FORK_COPY.mergeIntro} className="max-w-xl max-sm:max-w-full">
      <div className="flex flex-col gap-3 text-xs">
        {gated && (
          <div className="flex flex-col gap-2">
            <p className="text-text">{FORK_COPY.businessOnly}</p>
            <EntryView entry={upsell} />
          </div>
        )}
        {!gated && status.kind === 'loading' && <p className="text-text-muted">{FORK_COPY.loading}</p>}
        {!gated && status.kind === 'error' && (
          <div role="alert" className="flex items-center gap-2 text-error">
            <span className="flex-1">{status.code === 'NOT_FOUND' ? FORK_COPY.detached : mergeErrorText(status.code)}</span>
            {status.code !== 'NOT_FOUND' && status.code !== 'ROOT_DELETED' && (
              <Button size="sm" variant="outline" onClick={() => void loadStatus()}>
                {FORK_COPY.tryAgain}
              </Button>
            )}
          </div>
        )}

        {!gated && st && (
          <div className="rounded-md border border-border bg-bg p-2">
            <p className="text-13 font-medium text-text">{statusLine(st)}</p>
            <p className="text-text-muted">
              {st.conflicts > 0 && `${st.conflicts} conflict${st.conflicts === 1 ? '' : 's'} · `}
              {st.lastSyncedAt ? FORK_COPY.lastSynced(formatRelativeTime(st.lastSyncedAt)) : FORK_COPY.neverSynced}
              {st.sourceWorkspaceName ? ` · Original in ${st.sourceWorkspaceName}` : ''}
            </p>
          </div>
        )}

        {!gated && st && detached && <p role="status" className="text-text-muted">{FORK_COPY.detached}</p>}

        {!gated && st && !detached && (
          <>
            <div>
              <p className="mb-1 text-text-muted">{FORK_COPY.direction}</p>
              <Select
                value={direction}
                options={[
                  { value: 'fromSource', label: FORK_COPY.fromSource },
                  ...(toSourceOk ? [{ value: 'toSource', label: FORK_COPY.toSource }] : []),
                ]}
                onChange={(e) => changeDirection(e.target.value as ForkDirection)}
                aria-label={FORK_COPY.direction}
                disabled={busy}
                className="w-full"
              />
              {!toSourceOk && <p className="mt-1 text-text-muted">{FORK_COPY.needSourceEdit}</p>}
            </div>

            {scope && (
              <div className="flex items-center gap-2 text-text-muted">
                <span className="flex-1 truncate">{FORK_COPY.scopedTo(scope.name)}</span>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void loadReview(null)}>
                  {FORK_COPY.wholeCollection}
                </Button>
              </div>
            )}

            {offline && (
              <p role="status" className="flex items-center gap-1.5 text-text-muted">
                <WifiOff size={12} className="shrink-0" aria-hidden />
                {FORK_COPY.offline}
              </p>
            )}
            {!offline && blockedText && blockedText !== FORK_COPY.needSourceEdit && <p role="status" className="text-text-muted">{blockedText}</p>}

            {review.kind === 'idle' && (
              <div>
                <Button size="sm" variant="primary" onClick={() => void loadReview()} disabled={!!blockedText}>
                  {FORK_COPY.preview}
                </Button>
              </div>
            )}
            {review.kind === 'loading' && (
              <p role="status" className="flex items-center gap-1.5 text-text-muted">
                <Loader2 size={12} className="animate-spin" aria-hidden />
                {FORK_COPY.previewing}
              </p>
            )}
            {review.kind === 'error' && (
              <div role="alert" className="flex items-center gap-2 text-error">
                <span className="flex-1">{mergeErrorText(review.code)}</span>
                {review.code !== 'MERGE_TOO_LARGE' && review.code !== 'NOT_FOUND' && review.code !== 'ROOT_DELETED' && (
                  <Button size="sm" variant="outline" onClick={() => void loadReview()}>
                    {FORK_COPY.tryAgain}
                  </Button>
                )}
              </div>
            )}

            {review.kind === 'ready' && (
              <>
                {rows.length === 0 ? (
                  <p className="text-text-muted">{FORK_COPY.nothing}</p>
                ) : (
                  <ReviewList
                    rows={rows}
                    forkId={forkId}
                    scopeId={scope?.id}
                    diffKey={keys.diff}
                    picks={picks}
                    disabled={busy}
                    onPick={(rowId, group, pick) => setPicks((p) => withPick(p, rowId, group, pick))}
                    onPickAll={(pick) => setPicks((p) => withAllPicks(rows, p, pick))}
                  />
                )}
                {tooLarge && (
                  <p role="alert" className="text-error">
                    {FORK_COPY.tooLarge}
                  </p>
                )}
                {unresolved > 0 && (
                  <p role="status" className="text-text-muted">
                    {FORK_COPY.conflictsLeft(unresolved)}
                  </p>
                )}
              </>
            )}

            {subfolders && (
              <SubfolderPicker
                items={subfolders}
                scopeId={scope?.id ?? null}
                disabled={busy}
                onPick={(f) => void loadReview({ id: f.rowId, name: f.name })}
              />
            )}

            {merge.kind === 'error' && (
              <div role="alert" className="flex flex-col gap-1 rounded-md border border-error/30 bg-error/10 px-3 py-2 text-error">
                <p>{merge.code === 'OFFLINE' || merge.code === 'ERROR' ? FORK_COPY.unknownResult : mergeErrorText(merge.code)}</p>
                {merge.code === 'REFUSED' && (
                  <ul className="list-disc pl-4">
                    {(merge.refused?.length ? merge.refused.slice(0, 10) : [{}]).map((r, i) => {
                      const row = rows.find((x) => x.rowId === (r as ForkRefusal).rowId);
                      return (
                        <li key={i}>
                          {row?.name ?? 'An item'}: {refusalText(r as ForkRefusal)}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {(stale || merge.code === 'OFFLINE' || merge.code === 'ERROR') && (
                  <div>
                    <Button size="sm" variant="outline" onClick={() => void loadReview()}>
                      {FORK_COPY.refresh}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {merge.kind === 'confirm' ? (
            <>
              <span className="mr-auto text-text">
                Merge {rows.length} change{rows.length === 1 ? '' : 's'} into {direction === 'toSource' ? 'the original' : 'this fork'}?
              </span>
              <Button variant="ghost" data-autofocus onClick={() => setMerge({ kind: 'idle' })}>
                {FORK_COPY.cancel}
              </Button>
              <Button variant="primary" onClick={() => void runMerge()}>
                {FORK_COPY.merge}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                {FORK_COPY.close}
              </Button>
              {st && !detached && review.kind === 'ready' && rows.length > 0 && (
                <Button variant="primary" disabled={!mergeReady || stale} onClick={() => setMerge({ kind: 'confirm' })}>
                  {busy ? FORK_COPY.merging : FORK_COPY.merge}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────
// Review list (windowed)
// ─────────────────────────────────────────────────────────

function ReviewList({
  rows,
  forkId,
  scopeId,
  diffKey,
  picks,
  disabled,
  onPick,
  onPickAll,
}: {
  rows: PreviewRow[];
  forkId: string;
  scopeId?: string;
  diffKey: string;
  picks: Picks;
  disabled: boolean;
  onPick: (rowId: string, group: string, pick: ForkPick) => void;
  onPickAll: (pick: ForkPick) => void;
}) {
  const entries = useMemo(() => flattenPreview(rows), [rows]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detailH, setDetailH] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const layout = useMemo(() => layoutEntries(entries, expanded, detailH), [entries, expanded, detailH]);
  const [start, end] = visibleRange(layout, scrollTop, VIEW_HEIGHT);
  const viewH = Math.min(layout.total, VIEW_HEIGHT);

  const toggle = (key: string) => {
    setDetailH(0);
    setExpanded((cur) => (cur === key ? null : key));
  };

  return (
    <div
      role="list"
      aria-label="Changes to merge"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{ height: viewH }}
      className="relative overflow-y-auto rounded-md border border-border"
    >
      <div style={{ height: layout.total }} className="relative">
        {entries.slice(start, end).map((e, i) => {
          const idx = start + i;
          const top = layout.tops[idx]!;
          if (e.kind === 'header') {
            return (
              <div
                key={e.key}
                role="listitem"
                style={{ top, height: layout.heights[idx] }}
                className="absolute inset-x-0 flex items-center gap-2 bg-bg-elevated px-2 text-[11px] font-medium uppercase tracking-wide text-text-muted"
              >
                <span>
                  {SECTION_LABEL[e.section]} ({e.count})
                </span>
                {e.section === 'conflicts' && (
                  <span className="ml-auto flex gap-1 normal-case">
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onPickAll('fork')}>
                      All Fork
                    </Button>
                    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onPickAll('source')}>
                      All Source
                    </Button>
                  </span>
                )}
              </div>
            );
          }
          return (
            <ReviewRow
              key={e.key}
              entry={e}
              top={top}
              posInSet={idx + 1}
              setSize={entries.length}
              open={expanded === e.key}
              onToggle={() => toggle(e.key)}
              onDetailHeight={setDetailH}
              forkId={forkId}
              scopeId={scopeId}
              diffKey={diffKey}
              picks={picks}
              disabled={disabled}
              onPick={onPick}
            />
          );
        })}
      </div>
    </div>
  );
}

function ReviewRow({
  entry,
  top,
  posInSet,
  setSize,
  open,
  onToggle,
  onDetailHeight,
  forkId,
  scopeId,
  diffKey,
  picks,
  disabled,
  onPick,
}: {
  entry: Extract<FlatEntry, { kind: 'row' }>;
  top: number;
  posInSet: number;
  setSize: number;
  open: boolean;
  onToggle: () => void;
  onDetailHeight: (h: number) => void;
  forkId: string;
  scopeId?: string;
  diffKey: string;
  picks: Picks;
  disabled: boolean;
  onPick: (rowId: string, group: string, pick: ForkPick) => void;
}) {
  const { row } = entry;
  const chosen = row.conflicts.filter((g) => picks.has(pickKey(row.rowId, g))).length;
  const detailId = `fork-row-${row.rowId}`;
  return (
    <div
      role="listitem"
      aria-posinset={posInSet}
      aria-setsize={setSize}
      style={{ top, ...(open ? {} : { height: 40 }) }}
      className="absolute inset-x-0 border-t border-border first:border-t-0"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        onClick={onToggle}
        className="flex h-10 w-full items-center gap-2 px-2 text-left hover:bg-bg-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        <ChevronRight size={12} className={cn('shrink-0 text-text-muted transition-transform', open && 'rotate-90')} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-13 text-text">{row.name || '(untitled)'}</span>
        <span className="shrink-0 text-text-muted">
          {entry.section === 'conflicts' ? 'Conflict' : SECTION_LABEL[entry.section]}
          {entry.section === 'conflicts' && ` (${chosen} of ${row.conflicts.length} chosen)`}
        </span>
      </button>
      {open && (
        <RowDetail
          id={detailId}
          row={row}
          forkId={forkId}
          scopeId={scopeId}
          diffKey={diffKey}
          picks={picks}
          disabled={disabled}
          onPick={onPick}
          onHeight={onDetailHeight}
        />
      )}
    </div>
  );
}

function RowDetail({
  id,
  row,
  forkId,
  scopeId,
  diffKey,
  picks,
  disabled,
  onPick,
  onHeight,
}: {
  id: string;
  row: PreviewRow;
  forkId: string;
  scopeId?: string;
  diffKey: string;
  picks: Picks;
  disabled: boolean;
  onPick: (rowId: string, group: string, pick: ForkPick) => void;
  onHeight: (h: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [diff, setDiff] = useState<{ kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; diff: ForkRowDiff }>({ kind: 'loading' });
  const [full, setFull] = useState(false);
  const hasConflicts = row.conflicts.length > 0;

  const load = useCallback(async () => {
    setDiff({ kind: 'loading' });
    const res = await call<ForkRowDiff>({ op: 'diff', key: diffKey, forkId, rowId: row.rowId, ...(scopeId ? { scopeCollectionId: scopeId } : {}) });
    if (res.ok) setDiff({ kind: 'ready', diff: res.data });
    else if (res.code !== 'ABORTED') setDiff({ kind: 'error' });
  }, [diffKey, forkId, scopeId, row.rowId]);

  useEffect(() => {
    if (!hasConflicts) return;
    void load();
    // Collapsing (or opening another row) drops this row's two values.
    return () => void window.volt.fork({ op: 'abort', key: diffKey }).catch(() => undefined);
  }, [hasConflicts, load, diffKey]);

  // The list needs this row's height for its offsets; observed while open only.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    onHeight(el.offsetHeight);
    const ro = new ResizeObserver(() => onHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeight]);

  return (
    <div ref={ref} id={id} role="region" aria-label={`Details of ${row.name}`} className="flex flex-col gap-2 border-t border-border bg-bg px-3 py-2">
      {row.groups.length > 0 && (
        <p className="text-text-muted">Changes: {row.groups.map(groupLabel).join(', ')}</p>
      )}
      {hasConflicts && diff.kind === 'loading' && <p className="text-text-muted">{FORK_COPY.diffLoading}</p>}
      {hasConflicts && diff.kind === 'error' && (
        <div className="flex items-center gap-2 text-text-muted">
          <span className="flex-1">{FORK_COPY.diffError}</span>
          <Button size="sm" variant="ghost" onClick={() => void load()}>
            {FORK_COPY.tryAgain}
          </Button>
        </div>
      )}
      {row.conflicts.map((group) => (
        <fieldset key={group} className="flex min-w-0 flex-col gap-1 rounded border border-border p-2" disabled={disabled}>
          <legend className="px-1 text-[11px] font-medium text-text">{groupLabel(group)}</legend>
          {diff.kind === 'ready' && (
            <>
              <p className="text-[10px] text-text-muted">Before is the source, After is the fork.</p>
              {conflictBlocks(diff.diff, group).map((b) => (
                <DiffBlockView key={`${b.field}:${b.kind}`} block={b} full={full} onShowAll={() => setFull(true)} />
              ))}
            </>
          )}
          <div role="radiogroup" aria-label={`Keep which version of ${groupLabel(group)}`} className="flex gap-3">
            {(['fork', 'source'] as const).map((pick) => (
              <label key={pick} className="flex items-center gap-1.5 text-text">
                <input
                  type="radio"
                  name={`${row.rowId}:${group}`}
                  checked={picks.get(pickKey(row.rowId, group)) === pick}
                  onChange={() => onPick(row.rowId, group, pick)}
                />
                {pick === 'fork' ? FORK_COPY.pickFork : FORK_COPY.pickSource}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// "Merge a subfolder" (MERGE_TOO_LARGE)
// ─────────────────────────────────────────────────────────

function SubfolderPicker({
  items,
  scopeId,
  disabled,
  onPick,
}: {
  items: ForkSubfolder[];
  /** Current scope: its own row means "rows directly inside", which cannot be scoped on its own. */
  scopeId: string | null;
  disabled: boolean;
  onPick: (f: ForkSubfolder) => void;
}) {
  return (
    <section aria-label={FORK_COPY.pickSubfolder} className="flex flex-col gap-1 rounded-md border border-border bg-bg p-2">
      <p className="font-medium text-text">{FORK_COPY.pickSubfolder}</p>
      {items.length === 0 ? (
        <p className="text-text-muted">{FORK_COPY.tooLarge}</p>
      ) : (
        <ul className="flex max-h-40 flex-col overflow-y-auto">
          {items.slice(0, 50).map((f) => {
            const direct = f.rowId === scopeId;
            return (
              <li key={f.rowId} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-text">{direct ? FORK_COPY.directItems : f.name}</span>
                <span className="shrink-0 text-text-muted">{FORK_COPY.changesCount(f.count)}</span>
                <Button size="sm" variant="outline" disabled={disabled || direct} onClick={() => onPick(f)}>
                  Review
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
