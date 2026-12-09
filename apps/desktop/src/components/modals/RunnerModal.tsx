// Collection runner: run every request of a folder in order, optionally once
// per row of a CSV / JSON data file, and show the test results.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, FileSpreadsheet, Loader2, Play, Square, X } from 'lucide-react';
import {
  iterationCount,
  parseDataFile,
  stepFailed,
  summarizeRun,
  toJUnitXml,
  type DataRow,
  type RunItem,
  type RunStepResult,
  type RunSummary,
} from '@volt/shared';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { loadRunItems, runFolder, stopFolderRun, type FolderRunHandle } from '@/lib/run-folder';
import { cn, methodColorClass, statusColorClass } from '@/lib/util';
import { voltApi } from '@/lib/volt-api';
import { useModals } from '@/stores/modals';

type Phase = 'setup' | 'running' | 'done';

const FIELD =
  'h-8 w-full rounded-md border border-border bg-bg px-2.5 text-13 text-text outline-none focus:border-accent/70 focus:ring-1 focus:ring-accent/30';

function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

export function RunnerModal() {
  const { current, close } = useModals();
  const target = current.kind === 'runner' ? current : null;
  const qc = useQueryClient();

  const [items, setItems] = useState<RunItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [iterations, setIterations] = useState('1');
  const [delayMs, setDelayMs] = useState('0');
  const [bail, setBail] = useState(false);
  const [failOnStatus, setFailOnStatus] = useState(false);
  const [data, setData] = useState<{ name: string; rows: DataRow[] } | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  const [phase, setPhase] = useState<Phase>('setup');
  const [steps, setSteps] = useState<RunStepResult[]>([]);
  const [running, setRunning] = useState<{ id: string; iteration: number } | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const handle = useRef<FolderRunHandle | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const listEnd = useRef<HTMLDivElement>(null);

  const workspaceId = target?.workspaceId ?? null;
  const folderId = target?.folderId ?? null;

  // Fresh state each time the dialog opens for a folder.
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    setItems(null);
    setLoadError(null);
    setExcluded(new Set());
    setPhase('setup');
    setSteps([]);
    setSummary(null);
    setExpanded(new Set());
    loadRunItems(workspaceId, folderId)
      .then((list) => alive && setItems(list))
      .catch((e) => alive && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [workspaceId, folderId]);

  // Closing the dialog stops a run in progress.
  useEffect(() => {
    if (!target && handle.current) stopFolderRun(handle.current);
  }, [target]);

  useEffect(() => {
    if (phase === 'running') listEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [steps.length, phase]);

  const selected = useMemo(() => (items ?? []).filter((i) => !excluded.has(i.id)), [items, excluded]);
  const parsedIterations = Number(iterations);
  const iterationsValid = iterations === '' || (Number.isInteger(parsedIterations) && parsedIterations >= 1);
  const options = useMemo(
    () => ({
      iterations: iterations === '' || !iterationsValid ? undefined : parsedIterations,
      data: data?.rows,
      delayMs: Math.max(0, Number(delayMs) || 0),
      bail,
      failOnStatus,
    }),
    [iterations, iterationsValid, parsedIterations, data, delayMs, bail, failOnStatus],
  );
  const count = iterationCount(options);
  const total = selected.length * count;

  async function pickData(file: File | undefined) {
    if (!file) return;
    setDataError(null);
    try {
      const rows = parseDataFile(await file.text(), file.name);
      setData({ name: file.name, rows });
      // One iteration per row unless the user already asked for more.
      setIterations(String(rows.length));
    } catch (e) {
      setData(null);
      setDataError(e instanceof Error ? e.message : String(e));
    }
  }

  async function start() {
    if (!workspaceId || selected.length === 0 || !iterationsValid) return;
    const h: FolderRunHandle = { cancelled: false, inFlightId: null };
    handle.current = h;
    setSteps([]);
    setSummary(null);
    setExpanded(new Set());
    setPhase('running');
    try {
      const result = await runFolder(selected, options, h, {
        start: (item, iteration) => setRunning({ id: item.id, iteration }),
        step: (s) => setSteps((prev) => [...prev, s]),
      });
      setSummary(result.summary);
      // Failed requests open by default so the reason is visible.
      setExpanded(new Set(result.steps.flatMap((s, i) => (stepFailed(s, options) ? [i] : []))));
    } finally {
      handle.current = null;
      setRunning(null);
      setPhase('done');
      // Scripts may have written variables, and every send recorded history.
      qc.invalidateQueries({ queryKey: ['environments', workspaceId] });
      qc.invalidateQueries({ queryKey: ['globals'] });
      qc.invalidateQueries({ queryKey: ['history', workspaceId] });
    }
  }

  async function saveReport(kind: 'junit' | 'json') {
    if (!target || !summary) return;
    const text =
      kind === 'junit'
        ? toJUnitXml(target.name, steps, options)
        : JSON.stringify({ name: target.name, summary, steps }, null, 2);
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    await voltApi['response:saveBody']({
      defaultName: `${target.name.replace(/[^\w.-]+/g, '-') || 'run'}-report.${kind === 'junit' ? 'xml' : 'json'}`,
      contentBase64: btoa(bin),
    } as never);
  }

  const live = summary ?? summarizeRun(steps, { iterations: count, durationMs: 0 }, options);
  const currentItem = running ? selected.find((i) => i.id === running.id) : null;

  return (
    <Dialog
      open={!!target}
      onOpenChange={(v) => !v && close()}
      title={target ? (folderId ? `Run "${target.name}"` : 'Run workspace') : 'Run'}
      description={
        phase === 'setup'
          ? 'Sends every request in sidebar order and runs its tests.'
          : `${steps.length} of ${total} request${total === 1 ? '' : 's'} sent`
      }
      icon={<Play size={16} />}
      className="max-w-2xl"
      footer={
        phase === 'setup' ? (
          <>
            <span className="text-xs text-text-muted">
              {selected.length} request{selected.length === 1 ? '' : 's'}
              {count > 1 ? ` × ${count} iterations` : ''}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" type="button" onClick={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                type="button"
                disabled={selected.length === 0 || !iterationsValid}
                onClick={() => void start()}
                data-autofocus
              >
                <Play size={13} className="mr-1.5" />
                Run
              </Button>
            </div>
          </>
        ) : phase === 'running' ? (
          <>
            <span className="flex min-w-0 items-center gap-2 text-xs text-text-muted">
              <Loader2 size={13} className="flex-shrink-0 animate-spin" />
              <span className="truncate">{currentItem ? `Sending ${currentItem.name}…` : 'Running…'}</span>
            </span>
            <Button variant="danger" type="button" onClick={() => handle.current && stopFolderRun(handle.current)}>
              <Square size={12} className="mr-1.5" />
              Stop
            </Button>
          </>
        ) : (
          <>
            <div className="flex gap-2">
              <Button variant="ghost" type="button" onClick={() => void saveReport('junit')}>
                Save JUnit report
              </Button>
              <Button variant="ghost" type="button" onClick={() => void saveReport('json')}>
                Save JSON
              </Button>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" type="button" onClick={() => setPhase('setup')}>
                Run again
              </Button>
              <Button variant="primary" type="button" onClick={close} data-autofocus>
                Done
              </Button>
            </div>
          </>
        )
      }
    >
      {phase === 'setup' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Iterations</span>
              <input
                id="runner-iterations"
                type="number"
                min={1}
                value={iterations}
                onChange={(e) => setIterations(e.target.value)}
                aria-invalid={!iterationsValid}
                className={cn(FIELD, !iterationsValid && 'border-error')}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs text-text-muted">Delay between requests (ms)</span>
              <input
                id="runner-delay"
                type="number"
                min={0}
                step={100}
                value={delayMs}
                onChange={(e) => setDelayMs(e.target.value)}
                className={FIELD}
              />
            </label>
          </div>

          <div>
            <span className="mb-1 block text-xs text-text-muted">Data file</span>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.json,text/csv,application/json"
              className="hidden"
              onChange={(e) => {
                void pickData(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            {data ? (
              <div className="flex items-center gap-2 rounded-md border border-border bg-bg px-2.5 py-1.5">
                <FileSpreadsheet size={14} className="flex-shrink-0 text-text-muted" />
                <span className="min-w-0 flex-1 truncate text-13 text-text">{data.name}</span>
                <span className="flex-shrink-0 text-xs text-text-muted">
                  {data.rows.length} row{data.rows.length === 1 ? '' : 's'}
                </span>
                <button
                  type="button"
                  aria-label="Remove data file"
                  onClick={() => {
                    setData(null);
                    setIterations('1');
                  }}
                  className="rounded p-0.5 text-text-muted hover:bg-bg-elevated hover:text-text"
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <Button variant="outline" size="sm" type="button" onClick={() => fileInput.current?.click()}>
                  Choose file
                </Button>
                <span className="text-xs text-text-muted">
                  CSV or JSON. Each row is one iteration; its columns are available as {'{{variables}}'}.
                </span>
              </div>
            )}
            {dataError && <p className="mt-1.5 text-xs text-error">{dataError}</p>}
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-13 text-text">
              <input type="checkbox" checked={bail} onChange={(e) => setBail(e.target.checked)} className="h-3.5 w-3.5 accent-accent" />
              Stop at the first failure
            </label>
            <label className="flex items-center gap-2 text-13 text-text">
              <input
                type="checkbox"
                checked={failOnStatus}
                onChange={(e) => setFailOnStatus(e.target.checked)}
                className="h-3.5 w-3.5 accent-accent"
              />
              Count 4xx and 5xx responses as failures
            </label>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs text-text-muted">Requests</span>
              {items && items.length > 0 && (
                <button
                  type="button"
                  className="text-xs text-text-muted hover:text-text"
                  onClick={() => setExcluded(excluded.size > 0 ? new Set() : new Set(items.map((i) => i.id)))}
                >
                  {excluded.size > 0 ? 'Select all' : 'Select none'}
                </button>
              )}
            </div>
            <div className="max-h-56 overflow-y-auto rounded-md border border-border">
              {loadError ? (
                <p className="p-3 text-xs text-error">{loadError}</p>
              ) : items === null ? (
                <p className="p-3 text-xs text-text-muted">Loading…</p>
              ) : items.length === 0 ? (
                <p className="p-3 text-xs text-text-muted">This folder has no requests to run.</p>
              ) : (
                items.map((item) => (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-center gap-2 border-b border-border/60 px-2.5 py-1.5 last:border-b-0 hover:bg-bg-elevated/60"
                  >
                    <input
                      type="checkbox"
                      checked={!excluded.has(item.id)}
                      onChange={(e) => {
                        const next = new Set(excluded);
                        if (e.target.checked) next.delete(item.id);
                        else next.add(item.id);
                        setExcluded(next);
                      }}
                      className="h-3.5 w-3.5 flex-shrink-0 accent-accent"
                    />
                    <span className={cn('w-12 flex-shrink-0 font-mono text-[11px] font-semibold', methodColorClass(item.method))}>
                      {item.method}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-13 text-text">{item.name}</span>
                    {item.path.length > 0 && (
                      <span className="max-w-[40%] flex-shrink-0 truncate text-xs text-text-muted">{item.path.join(' / ')}</span>
                    )}
                  </label>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-2" data-testid="runner-summary">
            <Stat label="Requests" value={`${live.requests - live.failedRequests}/${phase === 'done' ? live.requests : total}`} tone={live.failedRequests > 0 ? 'bad' : 'good'} sub={live.failedRequests > 0 ? `${live.failedRequests} failed` : 'passed'} />
            <Stat label="Tests" value={`${live.tests.passed}/${live.tests.total}`} tone={live.tests.failed > 0 ? 'bad' : live.tests.total > 0 ? 'good' : 'plain'} sub={live.tests.failed > 0 ? `${live.tests.failed} failed` : live.tests.total > 0 ? 'passed' : 'no tests'} />
            <Stat label="Iterations" value={String(count)} tone="plain" sub={data ? data.name : 'no data file'} />
            <Stat label="Time" value={summary ? formatMs(summary.durationMs) : '…'} tone="plain" sub={summary?.stopped ? 'stopped early' : phase === 'done' ? 'finished' : 'running'} />
          </div>

          <div className="max-h-[46vh] overflow-y-auto rounded-md border border-border" data-testid="runner-steps">
            {steps.map((s, i) => {
              const failed = stepFailed(s, options);
              const open = expanded.has(i);
              const hasDetail = !!s.error || s.tests.length > 0;
              const showIteration = count > 1 && (i === 0 || steps[i - 1]!.iteration !== s.iteration);
              return (
                <div key={i}>
                  {showIteration && (
                    <div className="border-b border-border bg-bg px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-text-muted">
                      Iteration {s.iteration + 1}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={!hasDetail}
                    aria-expanded={hasDetail ? open : undefined}
                    onClick={() => {
                      const next = new Set(expanded);
                      if (open) next.delete(i);
                      else next.add(i);
                      setExpanded(next);
                    }}
                    className="flex w-full items-center gap-2 border-b border-border/60 px-2.5 py-1.5 text-left hover:bg-bg-elevated/60 disabled:cursor-default"
                  >
                    <ChevronRight size={12} className={cn('flex-shrink-0 text-text-muted transition-transform', open && 'rotate-90', !hasDetail && 'invisible')} />
                    {failed ? (
                      <X size={13} className="flex-shrink-0 text-error" aria-label="Failed" />
                    ) : (
                      <Check size={13} className="flex-shrink-0 text-success" aria-label="Passed" />
                    )}
                    <span className={cn('w-12 flex-shrink-0 font-mono text-[11px] font-semibold', methodColorClass(s.method))}>{s.method}</span>
                    <span className="min-w-0 flex-1 truncate text-13 text-text">{s.name}</span>
                    {s.tests.length > 0 && (
                      <span className="flex-shrink-0 text-xs text-text-muted">
                        {s.tests.filter((t) => t.passed).length}/{s.tests.length} tests
                      </span>
                    )}
                    <span className={cn('w-10 flex-shrink-0 text-right font-mono text-xs font-semibold', statusColorClass(s.status))}>
                      {s.status ?? '—'}
                    </span>
                    <span className="w-16 flex-shrink-0 text-right font-mono text-xs text-text-muted">{formatMs(s.durationMs)}</span>
                  </button>
                  {open && hasDetail && (
                    <div className="space-y-1 border-b border-border/60 bg-bg px-9 py-2">
                      {s.url && <p className="break-all font-mono text-[11px] text-text-muted">{s.url}</p>}
                      {s.error && <p className="break-words text-xs text-error">{s.error}</p>}
                      {s.tests.map((t, j) => (
                        <div key={j} className="flex items-start gap-1.5 text-xs">
                          {t.skipped ? (
                            <span className="mt-0.5 h-3 w-3 flex-shrink-0 text-center leading-3 text-text-muted">–</span>
                          ) : t.passed ? (
                            <Check size={12} className="mt-0.5 flex-shrink-0 text-success" />
                          ) : (
                            <X size={12} className="mt-0.5 flex-shrink-0 text-error" />
                          )}
                          <span className="min-w-0">
                            <span className="text-text">{t.name}</span>
                            {!t.passed && !t.skipped && t.error && <span className="block break-words text-error">{t.error}</span>}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {phase === 'running' && currentItem && (
              <div className="flex items-center gap-2 px-2.5 py-1.5 text-13 text-text-muted">
                <span className="w-3" />
                <Loader2 size={13} className="flex-shrink-0 animate-spin" />
                <span className={cn('w-12 flex-shrink-0 font-mono text-[11px] font-semibold', methodColorClass(currentItem.method))}>{currentItem.method}</span>
                <span className="truncate">{currentItem.name}</span>
              </div>
            )}
            {phase === 'done' && steps.length === 0 && <p className="p-3 text-xs text-text-muted">The run was stopped before any request was sent.</p>}
            <div ref={listEnd} />
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: 'good' | 'bad' | 'plain' }) {
  return (
    <div className="rounded-md border border-border bg-bg px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-text-muted">{label}</div>
      <div className={cn('font-mono text-base font-semibold', tone === 'good' ? 'text-success' : tone === 'bad' ? 'text-error' : 'text-text')}>{value}</div>
      <div className="truncate text-[11px] text-text-muted">{sub}</div>
    </div>
  );
}
