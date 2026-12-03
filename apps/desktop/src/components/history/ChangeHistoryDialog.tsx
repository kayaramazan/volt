// F4-02/F4-03 change history panel (docs/decisions/F4-ui.md §2–5, §7).
// Lazy chunk: App imports it with React.lazy only while the dialog is open.
// Pages (50 rows) and the expanded entry's diff live in component state only
// (at most 500 rows, one diff); closing unmounts the component, aborts what is
// still in flight and drops everything. No timer, no polling: one request per
// page or entry, and a first-page refetch on the existing `data:changed`
// event while open.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FilePlus2,
  History,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { CodeEditor } from '@/components/request/CodeEditor';
import { useAuthStatus, useCollections, useSyncStatus, useWorkspaces } from '@/hooks/useData';
import { onVoltEvent } from '@/lib/volt-api';
import { findWorkspace } from '@/lib/plan';
import {
  EMPTY_PAGER,
  HISTORY_COPY,
  RESTORE_BODY,
  RESTORE_UNSAVED,
  VIEWER_RESTORE_TEXT,
  absoluteTime,
  actorName,
  addPage,
  canLoadMore,
  capText,
  diffBlocks,
  entrySummary,
  isRecreate,
  keepLongerTitle,
  listErrorRetryable,
  listErrorText,
  prependFresh,
  relativeAgo,
  requestKey,
  restoreErrorText,
  restoreGate,
  retentionText,
  showRetention,
  type DiffBlock,
  type EntryDiff,
  type HistoryEntry,
  type HistoryErrorCode,
  type HistoryPage,
  type HistoryResult,
  type HistoryTable,
  type PagerState,
  type RestoreResult,
} from '@/lib/change-history';
import { cn } from '@/lib/util';
import { useModals } from '@/stores/modals';
import { isDraftDirty, useDrafts } from '@/stores/drafts';
import { toast } from '@/stores/toasts';

interface Target {
  workspaceId: string;
  table: HistoryTable;
  rowId: string;
  name: string;
}

export default function ChangeHistoryDialog() {
  const { current, close } = useModals();
  if (current.kind !== 'change-history') return null;
  const target: Target = { workspaceId: current.workspaceId, table: current.table, rowId: current.rowId, name: current.name };
  return <HistoryPanel key={`${target.table}:${target.rowId}`} target={target} onClose={close} />;
}

type ListStatus = { kind: 'loading' } | { kind: 'idle' } | { kind: 'more' } | { kind: 'error'; code: HistoryErrorCode };

/** Requests of this panel: keyed so unmount aborts them in main; results after unmount are ignored. */
function usePanelRequests() {
  const keys = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const live = keys.current;
    return () => {
      alive.current = false;
      for (const key of live) void window.volt.changeHistory({ op: 'abort', key }).catch(() => undefined);
      live.clear();
    };
  }, []);
  const run = useCallback(async <T,>(prefix: string, call: (key: string) => Promise<unknown>): Promise<HistoryResult<T> | null> => {
    const key = requestKey(prefix);
    keys.current.add(key);
    try {
      const res = (await call(key)) as HistoryResult<T>;
      return alive.current ? res : null;
    } catch {
      return alive.current ? { ok: false, code: 'ERROR' } : null;
    } finally {
      keys.current.delete(key);
    }
  }, []);
  return { run, alive };
}

function HistoryPanel({ target, onClose }: { target: Target; onClose: () => void }) {
  const { run, alive } = usePanelRequests();
  const [pager, setPager] = useState<PagerState>(EMPTY_PAGER);
  const [status, setStatus] = useState<ListStatus>({ kind: 'loading' });
  const [moreError, setMoreError] = useState<HistoryErrorCode | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [focusTop, setFocusTop] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);

  const { data: auth } = useAuthStatus();
  const meId = (auth as { userId?: string | null } | undefined)?.userId ?? null;
  const { data: sync } = useSyncStatus();
  const offline = (sync as { state?: string } | undefined)?.state === 'offline';
  const { data: workspaces } = useWorkspaces();
  const ws = findWorkspace(workspaces as never, target.workspaceId) as
    | { id: string; role?: string | null; planReadOnly?: boolean | null; ownerTeamId?: string | null }
    | undefined;
  const gate = restoreGate(ws, offline);

  const fetchPage = useCallback(
    (cursor: string | null) =>
      run<HistoryPage>('list', (key) =>
        window.volt.changeHistory({ op: 'list', key, workspaceId: target.workspaceId, table: target.table, rowId: target.rowId, cursor }),
      ),
    [run, target.workspaceId, target.table, target.rowId],
  );

  const loadFirst = useCallback(async () => {
    setStatus({ kind: 'loading' });
    const res = await fetchPage(null);
    if (!res) return;
    if (!res.ok) {
      setStatus({ kind: 'error', code: res.code });
      return;
    }
    setPager(addPage(EMPTY_PAGER, res.data));
    setStatus({ kind: 'idle' });
  }, [fetchPage]);

  /** First page again, newer rows on top (loaded pages and the open row stay). */
  const refreshTop = useCallback(async () => {
    const res = await fetchPage(null);
    if (!res || !res.ok) return false;
    setPager((p) => prependFresh(p, res.data));
    setStatus((s) => (s.kind === 'error' ? { kind: 'idle' } : s));
    return true;
  }, [fetchPage]);

  useEffect(() => {
    void loadFirst();
  }, [loadFirst]);

  // F4.md: refetch on the existing data:changed event, only while open.
  useEffect(() => {
    const off = onVoltEvent((event) => {
      const e = event as { type?: string; workspaceId?: string; table?: string };
      if (e.type === 'data:changed' && e.workspaceId === target.workspaceId && e.table === target.table) {
        void refreshTop();
      }
    });
    return off;
  }, [refreshTop, target.workspaceId, target.table]);

  const loadMore = async () => {
    if (!canLoadMore(pager) || status.kind === 'more') return;
    setStatus({ kind: 'more' });
    setMoreError(null);
    const res = await fetchPage(pager.nextCursor);
    if (!res) return;
    if (!res.ok) setMoreError(res.code);
    else setPager((p) => addPage(p, res.data));
    setStatus({ kind: 'idle' });
  };

  // After a restore, focus moves to the new top entry.
  useEffect(() => {
    if (!focusTop) return;
    setFocusTop(false);
    listRef.current?.querySelector<HTMLButtonElement>('[data-entry-button]')?.focus();
  }, [focusTop, pager.entries]);

  const onRestored = async () => {
    const wasDeleted = pager.entries[0]?.op === 'delete';
    toast.success(wasDeleted ? `${target.name} restored.` : 'Version restored.');
    setOpen(null);
    if (alive.current && (await refreshTop()) && alive.current) setFocusTop(true);
  };

  const keepTitle = keepLongerTitle(pager);
  const keepLonger = keepTitle ? { title: keepTitle } : null;

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Change history"
      description={target.name}
      className="max-w-3xl max-sm:max-w-full"
    >
      {status.kind === 'loading' ? (
        <p className="px-3 py-6 text-center text-xs text-text-muted">{HISTORY_COPY.loading}</p>
      ) : status.kind === 'error' && !pager.loaded ? (
        <ListError code={status.code} onRetry={() => void loadFirst()} />
      ) : pager.entries.length === 0 ? (
        <>
          <p className="px-3 py-6 text-center text-xs text-text-muted">{HISTORY_COPY.empty}</p>
          {pager.retentionDays !== null && <RetentionLine days={pager.retentionDays} keepLonger={keepLonger} offline={offline} />}
        </>
      ) : (
        <div className="flex max-h-[65vh] flex-col gap-2 overflow-y-auto">
          <ul ref={listRef} role="list" className="flex flex-col gap-1">
            {pager.entries.map((e, i) => (
              <EntryRow
                key={e.revision}
                entry={e}
                isCurrent={i === 0}
                recreated={isRecreate(pager.entries, i, pager.nextCursor !== null)}
                expanded={open === e.revision}
                onToggle={() => setOpen((o) => (o === e.revision ? null : e.revision))}
                meId={meId}
                target={target}
                gate={gate}
                run={run}
                onRestored={() => void onRestored()}
                onReload={() => void loadFirst()}
              />
            ))}
          </ul>
          {moreError && (
            <div className="flex items-center gap-2 rounded border border-error/30 bg-error/10 px-2 py-1.5 text-xs text-error">
              <span className="flex-1">{listErrorText(moreError)}</span>
              {listErrorRetryable(moreError) && (
                <Button size="sm" variant="ghost" onClick={() => void loadMore()}>
                  Try again
                </Button>
              )}
            </div>
          )}
          {canLoadMore(pager) && (
            <div className="flex justify-center">
              <Button size="sm" variant="outline" disabled={status.kind === 'more'} onClick={() => void loadMore()}>
                {status.kind === 'more' ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          )}
          {showRetention(pager) && pager.retentionDays !== null && (
            <RetentionLine days={pager.retentionDays} keepLonger={keepLonger} offline={offline} />
          )}
        </div>
      )}
    </Dialog>
  );
}

function ListError({ code, onRetry }: { code: HistoryErrorCode; onRetry: () => void }) {
  const boxed = code === 'ERROR';
  return (
    <div
      className={cn(
        'flex items-center gap-2 px-3 py-4 text-xs',
        boxed ? 'rounded border border-error/30 bg-error/10 text-error' : 'justify-center text-text-muted',
      )}
    >
      <span className={boxed ? 'flex-1' : undefined}>{listErrorText(code)}</span>
      {listErrorRetryable(code) && (
        <Button size="sm" variant="ghost" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function RetentionLine({
  days,
  keepLonger,
  offline,
}: {
  days: number;
  keepLonger: { title: string } | null;
  offline: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    try {
      await window.volt.openAccount('/account/billing/');
    } catch {
      toast.error("Couldn't open your account. Try again.");
    } finally {
      setOpening(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 py-1 text-[11px] text-text-muted">
      <span>{retentionText(days)}</span>
      {keepLonger && (
        <Button
          size="sm"
          variant="ghost"
          disabled={opening || offline}
          title={offline ? 'Connect to the internet to open your account.' : keepLonger.title}
          onClick={() => void open()}
        >
          <ExternalLink size={11} aria-hidden />
          {opening ? 'Opening…' : 'Keep history longer'}
        </Button>
      )}
    </div>
  );
}

function OpIcon({ op }: { op: string }) {
  const cls = 'shrink-0 text-text-muted';
  if (op === 'create') return <FilePlus2 size={12} className={cls} aria-hidden />;
  if (op === 'delete') return <Trash2 size={12} className={cls} aria-hidden />;
  if (op === 'restore') return <RotateCcw size={12} className={cls} aria-hidden />;
  if (op === 'update') return <Pencil size={12} className={cls} aria-hidden />;
  return <History size={12} className={cls} aria-hidden />;
}

type DiffState = { kind: 'loading' } | { kind: 'error'; code: HistoryErrorCode } | { kind: 'ready'; diff: EntryDiff };
type RestoreState = { kind: 'idle' } | { kind: 'confirm' } | { kind: 'busy' } | { kind: 'error'; text: string; reload: boolean };

function EntryRow({
  entry,
  isCurrent,
  recreated,
  expanded,
  onToggle,
  meId,
  target,
  gate,
  run,
  onRestored,
  onReload,
}: {
  entry: HistoryEntry;
  isCurrent: boolean;
  recreated: boolean;
  expanded: boolean;
  onToggle: () => void;
  meId: string | null;
  target: Target;
  gate: ReturnType<typeof restoreGate>;
  run: ReturnType<typeof usePanelRequests>['run'];
  onRestored: () => void;
  onReload: () => void;
}) {
  const regionId = `history-entry-${entry.revision}`;
  const at = Date.parse(entry.at);
  const when = Number.isNaN(at) ? '' : relativeAgo(at);
  const who = actorName(entry.actor, meId);
  return (
    <li className="rounded border border-border bg-bg-elevated">
      <button
        type="button"
        data-entry-button
        aria-expanded={expanded}
        aria-controls={regionId}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-left text-xs hover:bg-bg"
      >
        {expanded ? (
          <ChevronDown size={12} className="shrink-0 text-text-muted" aria-hidden />
        ) : (
          <ChevronRight size={12} className="shrink-0 text-text-muted" aria-hidden />
        )}
        <OpIcon op={recreated ? 'restore' : entry.op} />
        <span className="min-w-0 flex-1 truncate text-text">{entrySummary(entry, recreated)}</span>
        <span className="text-[11px] text-text-muted max-sm:basis-full max-sm:pl-7" title={Number.isNaN(at) ? undefined : absoluteTime(at)}>
          by <span className="text-text">{who}</span> · {when}
        </span>
      </button>
      {expanded && (
        <EntryDetail
          id={regionId}
          entry={entry}
          isCurrent={isCurrent}
          target={target}
          gate={gate}
          run={run}
          onRestored={onRestored}
          onReload={onReload}
          onCancelFocus={() => document.querySelector<HTMLButtonElement>(`[aria-controls="${regionId}"]`)?.focus()}
        />
      )}
    </li>
  );
}

function EntryDetail({
  id,
  entry,
  isCurrent,
  target,
  gate,
  run,
  onRestored,
  onReload,
  onCancelFocus,
}: {
  id: string;
  entry: HistoryEntry;
  isCurrent: boolean;
  target: Target;
  gate: ReturnType<typeof restoreGate>;
  run: ReturnType<typeof usePanelRequests>['run'];
  onRestored: () => void;
  onReload: () => void;
  onCancelFocus: () => void;
}) {
  const [diff, setDiff] = useState<DiffState>({ kind: 'loading' });
  const [restore, setRestore] = useState<RestoreState>({ kind: 'idle' });
  // "Show all": the server's 20 KB preview cap and ours are lifted for this entry.
  const [full, setFull] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const { data: collections } = useCollections(target.workspaceId);

  const load = useCallback(async () => {
    setDiff((d) => (d.kind === 'ready' ? d : { kind: 'loading' }));
    const res = await run<EntryDiff>('entry', (key) =>
      window.volt.changeHistory({
        op: 'entry',
        key,
        workspaceId: target.workspaceId,
        table: target.table,
        rowId: target.rowId,
        revision: entry.revision,
        full,
      }),
    );
    if (!res) return;
    setDiff(res.ok ? { kind: 'ready', diff: res.data } : { kind: 'error', code: res.code });
  }, [run, target.workspaceId, target.table, target.rowId, entry.revision, full]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (restore.kind === 'confirm') confirmRef.current?.focus();
  }, [restore.kind]);

  const blocks = useMemo(() => {
    if (diff.kind !== 'ready') return [];
    const names = new Map((collections ?? []).map((c) => [c.id, c.name]));
    return diffBlocks(entry.fields, diff.diff, entry.omitted ?? [], (id) => names.get(id));
  }, [diff, entry.fields, entry.omitted, collections]);
  const anyCut = blocks.some((b) => (b.kind === 'note' && b.cut) || (b.kind === 'code' && b.truncated));

  // Deleted: restoring brings back the row as it was just before the delete.
  const asOf = entry.op === 'delete' ? (BigInt(entry.revision) - 1n).toString() : entry.revision;
  const canRestoreThis = !isCurrent || entry.op === 'delete';
  const tabDirty =
    target.table === 'request' &&
    isDraftDirty(useDrafts.getState().drafts.get(target.rowId), qc.getQueryData(['request', target.rowId]), target.rowId);
  const versionTime = (() => {
    const t = Date.parse(entry.at);
    return Number.isNaN(t) ? 'this version' : absoluteTime(t);
  })();

  const doRestore = async () => {
    setRestore({ kind: 'busy' });
    let res: RestoreResult;
    try {
      res = (await window.volt.changeHistory({
        op: 'restore',
        workspaceId: target.workspaceId,
        table: target.table,
        rowId: target.rowId,
        asOf,
      })) as RestoreResult;
    } catch {
      res = { ok: false, code: 'ERROR' };
    }
    if (res.ok) {
      // The open tab re-renders with the restored values (unsaved edits replaced).
      if (target.table === 'request') useDrafts.getState().clearDraft(target.rowId);
      void qc.invalidateQueries({ queryKey: ['request', target.rowId] });
      void qc.invalidateQueries({ queryKey: ['requests', target.workspaceId] });
      void qc.invalidateQueries({ queryKey: ['collections', target.workspaceId] });
      setRestore({ kind: 'idle' });
      onRestored();
      return;
    }
    setRestore({ kind: 'error', text: restoreErrorText(res.code, res.message), reload: res.code === 'CONFLICT' });
  };

  return (
    <div id={id} role="region" aria-label="Changes in this version" className="flex flex-col gap-2 border-t border-border p-2">
      {diff.kind === 'loading' && <p className="text-[11px] text-text-muted">{HISTORY_COPY.loading}</p>}
      {diff.kind === 'error' && (
        <div className="flex items-center gap-2 text-[11px] text-text-muted">
          <span className="flex-1">{listErrorText(diff.code)}</span>
          {listErrorRetryable(diff.code) && (
            <Button size="sm" variant="ghost" onClick={() => void load()}>
              Try again
            </Button>
          )}
        </div>
      )}
      {diff.kind === 'ready' && blocks.length === 0 && (
        <p className="text-[11px] text-text-muted">{entry.op === 'restore' ? 'Restored an earlier version.' : 'No field changes to show.'}</p>
      )}
      {blocks.map((b) => (
        <DiffBlockView key={`${b.field}:${b.kind}`} block={b} full={full} onShowAll={() => setFull(true)} />
      ))}
      {anyCut && !full && !blocks.some((b) => b.kind === 'code' && b.truncated) && (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setFull(true)}>
            Show all
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-1.5 border-t border-border pt-2">
        {!canRestoreThis ? (
          <p className="text-[11px] text-text-muted">This is the current version.</p>
        ) : gate.kind === 'viewer' ? (
          <p className="text-[11px] text-text-muted">{VIEWER_RESTORE_TEXT}</p>
        ) : restore.kind === 'confirm' || (restore.kind === 'busy') ? (
          <div className="flex flex-col gap-1.5 text-xs">
            <p className="text-text">Restore &quot;{versionTime}&quot;?</p>
            <p className="text-[11px] text-text-muted">{RESTORE_BODY}</p>
            {tabDirty && <p className="text-[11px] text-warning">{RESTORE_UNSAVED}</p>}
            <div className="flex gap-1">
              <Button ref={confirmRef} size="sm" variant="primary" disabled={restore.kind === 'busy'} onClick={() => void doRestore()}>
                <RotateCcw size={11} aria-hidden />
                {restore.kind === 'busy' ? 'Restoring…' : 'Restore'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={restore.kind === 'busy'}
                onClick={() => {
                  setRestore({ kind: 'idle' });
                  onCancelFocus();
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={gate.kind === 'disabled'}
              title={gate.kind === 'disabled' ? gate.text : undefined}
              onClick={() => setRestore({ kind: 'confirm' })}
            >
              <RotateCcw size={11} aria-hidden />
              Restore this version
            </Button>
            {gate.kind === 'disabled' && <span className="text-[11px] text-text-muted">{gate.text}</span>}
          </div>
        )}
        {restore.kind === 'error' && (
          <div role="alert" className="flex items-center gap-2 rounded border border-error/30 bg-error/10 px-2 py-1.5 text-xs text-error">
            <span className="flex-1">{restore.text}</span>
            {restore.reload && (
              <Button size="sm" variant="ghost" onClick={onReload}>
                Refresh
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function DiffBlockView({ block, full, onShowAll }: { block: DiffBlock; full: boolean; onShowAll: () => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-[11px] font-medium text-text">{block.label}</p>
      {block.kind === 'scalar' && <ScalarDiff before={block.before} after={block.after} />}
      {block.kind === 'note' && <p className="text-[11px] text-text-muted">{block.text}</p>}
      {block.kind === 'keyed' && <KeyedDiff rows={block.rows} />}
      {block.kind === 'code' && (
        <CodeDiff
          language={block.language}
          before={block.before}
          after={block.after}
          serverCut={!!block.truncated}
          full={full}
          onShowAll={onShowAll}
        />
      )}
    </div>
  );
}

function ScalarDiff({ before, after }: { before?: string; after?: string }) {
  return (
    <div className="select-text font-mono text-[11px]">
      {before !== undefined && (
        <p className="break-all text-error">
          <span aria-hidden>- </span>
          <span className="sr-only">Before: </span>
          {before || '(empty)'}
        </p>
      )}
      {after !== undefined && (
        <p className="break-all text-success">
          <span aria-hidden>+ </span>
          <span className="sr-only">After: </span>
          {after || '(empty)'}
        </p>
      )}
    </div>
  );
}

const MARK_LABEL = { '+': 'added', '-': 'removed', '~': 'changed' } as const;

function KeyedDiff({ rows }: { rows: Array<{ mark: '+' | '-' | '~'; key: string; text: string }> }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 20);
  if (rows.length === 0) return <p className="text-[11px] text-text-muted">No key changes.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="select-text font-mono text-[11px]">
        <tbody>
          {shown.map((r, i) => (
            <tr key={`${r.mark}${r.key}${i}`} className={r.mark === '+' ? 'text-success' : r.mark === '-' ? 'text-error' : 'text-text'}>
              <td className="pr-1 align-top" aria-label={MARK_LABEL[r.mark]}>
                {r.mark}
              </td>
              <td className="whitespace-nowrap pr-3 align-top">{r.key || '(no key)'}</td>
              <td className="break-all align-top text-text-muted">{r.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!all && rows.length > 20 && (
        <div className="flex items-center gap-2 pt-1 text-[11px] text-text-muted">
          <span>and {rows.length - 20} more changes</span>
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            Show all
          </Button>
        </div>
      )}
    </div>
  );
}

function CodeDiff({
  language,
  before,
  after,
  serverCut,
  full,
  onShowAll,
}: {
  language: 'json' | 'text';
  before?: string;
  after?: string;
  /** The server sent only the first 20 KB (a cut JSON text: shown as text). */
  serverCut: boolean;
  full: boolean;
  onShowAll: () => void;
}) {
  const b = before !== undefined ? capText(before, full) : null;
  const a = after !== undefined ? capText(after, full) : null;
  const truncated = serverCut || !!(b?.truncated || a?.truncated);
  const lang = serverCut ? 'text' : language;
  return (
    <div className="flex flex-col gap-1">
      {truncated && !full && (
        <div className="flex items-center gap-2 text-[11px] text-text-muted">
          <span>Large body: showing the first 20 KB.</span>
          <Button size="sm" variant="ghost" onClick={onShowAll}>
            Show all
          </Button>
        </div>
      )}
      {b && (
        <div>
          <p className="text-[10px] uppercase text-text-muted">Before</p>
          <div className="flex max-h-48 min-h-[3rem] flex-col overflow-auto rounded border border-border">
            <CodeEditor value={b.text} language={lang} readOnly className="min-h-[3rem]" />
          </div>
        </div>
      )}
      {a && (
        <div>
          <p className="text-[10px] uppercase text-text-muted">After</p>
          <div className="flex max-h-48 min-h-[3rem] flex-col overflow-auto rounded border border-border">
            <CodeEditor value={a.text} language={lang} readOnly className="min-h-[3rem]" />
          </div>
        </div>
      )}
    </div>
  );
}
