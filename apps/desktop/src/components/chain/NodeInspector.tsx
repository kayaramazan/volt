import { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Circle,
  CircleSlash,
  ExternalLink,
  Loader2,
  MinusCircle,
  Plus,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';

import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { CodeEditor } from '@/components/request/CodeEditor';
import { cn, formatBytes, methodColorClass, rowId, statusColorClass } from '@/lib/util';
import {
  STAGES,
  type ChainNode,
  type ExtractRule,
  type NodeOverrides,
  type NodeRun,
  type StageKey,
  type StageState,
} from '@/lib/chain/types';
import { nodeUrl } from '@/lib/send-saved';
import type { RequestMeta } from './RequestNode';
import { RequestDataSection } from './RequestDataSection';
import { Collapsible, Section } from './inspector-ui';

interface Props {
  workspaceId: string;
  node: ChainNode;
  meta: RequestMeta | undefined;
  run: NodeRun | undefined;
  running: boolean;
  onChangeExtracts: (extracts: ExtractRule[]) => void;
  onChangeOverrides: (overrides: NodeOverrides | undefined) => void;
  onDelete: () => void;
  onOpenRequest: () => void;
  onClose: () => void;
}

export function NodeInspector({
  workspaceId,
  node,
  meta,
  run,
  running,
  onChangeExtracts,
  onChangeOverrides,
  onDelete,
  onOpenRequest,
  onClose,
}: Props) {
  const [width, startResize] = useInspectorWidth();
  const url = run?.sent?.url ?? (meta ? nodeUrl(meta.url, node.overrides) : undefined);
  return (
    // `nokey`: keys typed in here (Backspace in an input) never reach React Flow.
    <aside
      className="nokey relative flex h-full flex-shrink-0 flex-col border-l border-border bg-bg"
      style={{ width }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        onMouseDown={startResize}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-accent/30"
      />
      {/* Header */}
      <div className="flex items-start gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'font-mono text-xs font-bold',
                meta ? methodColorClass(meta.method) : 'text-error',
              )}
            >
              {meta?.method ?? '???'}
            </span>
            <span className="truncate text-sm font-medium text-text">
              {meta?.name ?? 'Deleted request'}
            </span>
          </div>
          <p
            className="mt-0.5 truncate font-mono text-[11px] text-text-muted"
            title={url}
          >
            {url}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-text-muted hover:bg-bg-elevated hover:text-text"
          aria-label="Close panel"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex items-center gap-1 border-b border-border px-3 py-1.5">
        <Button size="sm" variant="ghost" onClick={onOpenRequest} disabled={!meta}>
          <ExternalLink size={12} />
          Open request
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onDelete}
          disabled={running}
          className="hover:text-error"
        >
          <Trash2 size={12} />
          Remove from board
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <RunSection run={run} />
        {meta && (
          <RequestDataSection
            key={node.requestId}
            requestId={node.requestId}
            workspaceId={workspaceId}
            overrides={node.overrides}
            onChangeOverrides={onChangeOverrides}
            sent={run?.sentRequest}
            disabled={running}
          />
        )}
        <ExtractSection
          extracts={node.extracts}
          run={run}
          disabled={running}
          onChange={onChangeExtracts}
        />
        {run?.response && <ResponseSection run={run} />}
      </div>
    </aside>
  );
}

// ─── Last run ───────────────────────────────────────────────

function RunSection({ run }: { run: NodeRun | undefined }) {
  if (!run) {
    return (
      <Section title="Last run">
        <p className="text-xs text-text-muted">
          Not run yet. Press <span className="font-medium text-text">Run chain</span> to execute the
          board.
        </p>
      </Section>
    );
  }

  return (
    <Section
      title="Last run"
      aside={
        run.status === 'success' || run.status === 'failed' ? (
          <span className="flex items-center gap-2 text-[11px] text-text-muted">
            {run.statusCode != null && (
              <span className={cn('font-mono font-semibold', statusColorClass(run.statusCode))}>
                {run.statusCode} {run.statusText}
              </span>
            )}
            {run.durationMs != null && <span>{Math.round(run.durationMs)} ms</span>}
            {run.sizeBytes != null && <span>{formatBytes(run.sizeBytes)}</span>}
          </span>
        ) : null
      }
    >
      {run.message && (
        <div
          className={cn(
            'mb-3 flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs',
            run.status === 'failed'
              ? 'border-error/40 bg-error/10 text-error'
              : 'border-border bg-bg-elevated text-text-muted',
          )}
        >
          {run.status === 'failed' ? (
            <AlertTriangle size={13} className="mt-px flex-shrink-0" />
          ) : (
            <CircleSlash size={13} className="mt-px flex-shrink-0" />
          )}
          <span className="break-words font-mono text-[11px] leading-relaxed">{run.message}</span>
        </div>
      )}

      {/* Stage timeline */}
      <ol className="relative">
        {STAGES.map((s, i) => (
          <StageRow
            key={s.key}
            label={s.label}
            state={run.stages[s.key]}
            detail={stageDetail(s.key, run)}
            last={i === STAGES.length - 1}
          />
        ))}
      </ol>

      {run.tests.length > 0 && (
        <div className="mt-3">
          <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
            Tests
          </h4>
          <ul className="space-y-0.5 font-mono text-[11px]">
            {run.tests.map((t, idx) => (
              <li
                key={idx}
                className={cn(
                  t.skipped ? 'text-text-muted' : t.passed ? 'text-success' : 'text-error',
                )}
              >
                {t.skipped ? '○' : t.passed ? '✓' : '✗'} {t.name}
                {!t.passed && t.error && <span className="text-text-muted"> — {t.error}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(run.preLogs.length > 0 || run.postLogs.length > 0) && (
        <Collapsible title={`Console (${run.preLogs.length + run.postLogs.length})`}>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-bg-elevated p-2 font-mono text-[10.5px] text-text-muted">
            {[
              ...run.preLogs.map((l) => `[pre] ${l}`),
              ...run.postLogs.map((l) => `[post] ${l}`),
            ].join('\n')}
          </pre>
        </Collapsible>
      )}
    </Section>
  );
}

function stageDetail(key: StageKey, run: NodeRun): string | undefined {
  const state = run.stages[key];
  if (state === 'failed' && run.failedStage === key) return run.message;
  switch (key) {
    case 'prepare':
      return state === 'ok' ? 'Variables, auth and URL resolved' : undefined;
    case 'preScript':
      return state === 'none' ? 'No script' : undefined;
    case 'request':
      return state === 'ok' && run.statusCode != null
        ? `${run.statusCode} ${run.statusText ?? ''} · ${Math.round(run.durationMs ?? 0)} ms`
        : undefined;
    case 'postScript':
      return state === 'none' ? 'No script' : undefined;
    case 'tests':
      if (state === 'none') return 'No tests';
      return state === 'ok'
        ? `${run.tests.filter((t) => t.passed).length}/${run.tests.length} passed`
        : undefined;
    case 'extract':
      if (state === 'none') return 'No extract rules';
      return state === 'ok' ? run.extracted.map((x) => `{{${x.variable}}}`).join(', ') : undefined;
  }
}

function StageRow({
  label,
  state,
  detail,
  last,
}: {
  label: string;
  state: StageState;
  detail?: string;
  last: boolean;
}) {
  const icon = {
    pending: <Circle size={14} className="text-border" />,
    running: <Loader2 size={14} className="animate-spin text-accent" />,
    ok: <CheckCircle2 size={14} className="text-success" />,
    failed: <XCircle size={14} className="text-error" />,
    none: <MinusCircle size={14} className="text-text-muted/50" />,
    skipped: <CircleSlash size={14} className="text-text-muted/50" />,
  }[state];
  return (
    <li className="relative flex gap-2.5 pb-2.5">
      {!last && <span className="absolute left-[6.5px] top-4 h-[calc(100%-12px)] w-px bg-border" />}
      <span className="relative z-10 mt-px flex-shrink-0 bg-bg">{icon}</span>
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            'text-xs',
            state === 'failed'
              ? 'font-medium text-error'
              : state === 'none' || state === 'skipped'
                ? 'text-text-muted'
                : 'text-text',
          )}
        >
          {label}
        </p>
        {detail && (
          <p
            className={cn(
              'mt-0.5 break-words text-[11px]',
              state === 'failed' ? 'font-mono text-error/90' : 'text-text-muted',
            )}
          >
            {detail}
          </p>
        )}
      </div>
    </li>
  );
}

// ─── Extract rules ──────────────────────────────────────────

function ExtractSection({
  extracts,
  run,
  disabled,
  onChange,
}: {
  extracts: ExtractRule[];
  run: NodeRun | undefined;
  disabled: boolean;
  onChange: (next: ExtractRule[]) => void;
}) {
  const extractedValue = (variable: string) =>
    run?.extracted.find((x) => x.variable === variable.trim())?.value;

  return (
    <Section title="Pass data to next requests">
      <p className="mb-2 text-[11px] leading-relaxed text-text-muted">
        Copy a value from this response into a global variable. Requests connected after this one
        can use it as <code className="font-mono text-text">{'{{name}}'}</code>.
      </p>
      <div className="space-y-1.5">
        {extracts.map((x) => {
          const value = extractedValue(x.variable);
          return (
            <div key={x.id}>
              <div className="flex items-center gap-1.5">
                <Input
                  value={x.path}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange(
                      extracts.map((r) => (r.id === x.id ? { ...r, path: e.target.value } : r)),
                    )
                  }
                  placeholder="data.token"
                  className="h-7 flex-1 font-mono text-[11px]"
                  aria-label="JSON path"
                />
                <ChevronRight size={12} className="flex-shrink-0 text-text-muted" />
                <Input
                  value={x.variable}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange(
                      extracts.map((r) => (r.id === x.id ? { ...r, variable: e.target.value } : r)),
                    )
                  }
                  placeholder="authToken"
                  className="h-7 w-28 font-mono text-[11px]"
                  aria-label="Variable name"
                />
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange(extracts.filter((r) => r.id !== x.id))}
                  className="rounded p-1 text-text-muted hover:bg-bg-elevated hover:text-error disabled:opacity-50"
                  aria-label="Remove rule"
                >
                  <Trash2 size={12} />
                </button>
              </div>
              {value !== undefined && (
                <p
                  className="ml-1 mt-0.5 truncate font-mono text-[10px] text-success"
                  title={JSON.stringify(value)}
                >
                  = {JSON.stringify(value)}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={disabled}
        onClick={() => onChange([...extracts, { id: rowId('ex'), path: '', variable: '' }])}
        className="mt-1.5 -ml-2"
      >
        <Plus size={12} />
        Add rule
      </Button>
    </Section>
  );
}

// ─── Response ───────────────────────────────────────────────

function ResponseSection({ run }: { run: NodeRun }) {
  const res = run.response!;
  const [tab, setTab] = useState<'body' | 'headers'>('body');
  const pretty = useMemo(() => {
    if (res.bodyText == null) return null;
    try {
      return JSON.stringify(JSON.parse(res.bodyText), null, 2);
    } catch {
      return res.bodyText;
    }
  }, [res.bodyText]);
  const isJson = pretty !== res.bodyText || /json/i.test(res.contentType ?? '');

  return (
    <Section
      title="Response"
      aside={
        <div className="flex gap-0.5 rounded-md bg-bg-elevated p-0.5 text-[11px]">
          {(['body', 'headers'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                'rounded px-2 py-0.5 capitalize',
                tab === t ? 'bg-bg text-text shadow-sm' : 'text-text-muted hover:text-text',
              )}
            >
              {t}
              {t === 'headers' && ` (${res.headers.length})`}
            </button>
          ))}
        </div>
      }
    >
      {tab === 'body' ? (
        pretty == null ? (
          <p className="text-xs text-text-muted">
            Binary or large body — open the request to inspect it.
          </p>
        ) : (
          <div className="h-72 overflow-hidden rounded-md border border-border">
            <CodeEditor
              value={pretty}
              language={isJson ? 'json' : 'text'}
              readOnly
              enableVarEditor={false}
            />
          </div>
        )
      ) : (
        <dl className="max-h-72 space-y-1 overflow-auto font-mono text-[11px]">
          {res.headers.map(([k, v], i) => (
            <div key={i} className="flex gap-2">
              <dt className="flex-shrink-0 text-text-muted">{k}:</dt>
              <dd className="min-w-0 break-all text-text">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {res.truncated && tab === 'body' && (
        <p className="mt-1 text-[10px] text-text-muted">Body truncated for display.</p>
      )}
    </Section>
  );
}

// ─── Width ──────────────────────────────────────────────────

const WIDTH_KEY = 'volt.chain.inspectorWidth';
const MIN_WIDTH = 340;
const MAX_WIDTH = 760;
const DEFAULT_WIDTH = 380;

const clampWidth = (w: number) =>
  Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.min(w, window.innerWidth - 320)));

function readWidth(): number {
  try {
    const n = Number(localStorage.getItem(WIDTH_KEY));
    return n ? clampWidth(n) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

/** Drag the panel's left edge to resize; the width is remembered. */
function useInspectorWidth(): [number, (e: React.MouseEvent) => void] {
  const [width, setWidth] = useState(readWidth);
  const widthRef = useRef(width);
  widthRef.current = width;

  const start = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = widthRef.current;
    const onMove = (ev: MouseEvent) => setWidth(clampWidth(startW + startX - ev.clientX));
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
      try {
        localStorage.setItem(WIDTH_KEY, String(widthRef.current));
      } catch {
        /* not persisted */
      }
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  return [width, start];
}
