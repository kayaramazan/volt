import { createContext, memo, useContext } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  Clock,
  Loader2,
  PenLine,
  Variable,
  XCircle,
} from 'lucide-react';

import { cn, formatBytes, methodColorClass, statusColorClass } from '@/lib/util';
import { NODE_WIDTH } from '@/lib/chain/graph';
import {
  STAGES,
  overriddenFields,
  type ExtractRule,
  type NodeOverrides,
  type NodeRun,
  type StageState,
} from '@/lib/chain/types';
import { nodeUrl } from '@/lib/send-saved';

export interface RequestMeta {
  id: string;
  name: string;
  method: string;
  url: string;
}

/** Board-level data the nodes read (keeps derived state out of node.data). */
export interface ChainBoardContextValue {
  requests: Map<string, RequestMeta>;
  runs: Record<string, NodeRun>;
  /** Planned execution position per node (1-based). */
  order: Map<string, number>;
  running: boolean;
}

export const ChainBoardContext = createContext<ChainBoardContextValue>({
  requests: new Map(),
  runs: {},
  order: new Map(),
  running: false,
});

export type RequestNodeData = {
  requestId: string;
  extracts: ExtractRule[];
  overrides?: NodeOverrides;
};

const statusRing: Record<string, string> = {
  queued: 'border-border',
  running: 'border-accent volt-chain-running',
  success: 'border-success/70',
  failed: 'border-error/80',
  skipped: 'border-border border-dashed opacity-70',
};

const stageColor: Record<StageState, string> = {
  pending: 'bg-border',
  running: 'bg-accent animate-pulse',
  ok: 'bg-success',
  failed: 'bg-error',
  none: 'bg-border/40',
  skipped: 'bg-border/40',
};

function RequestNodeImpl({ id, data, selected }: NodeProps) {
  const { requestId, extracts, overrides } = data as RequestNodeData;
  const custom = overriddenFields(overrides);

  const { requests, runs, order, running } = useContext(ChainBoardContext);
  const req = requests.get(requestId);
  const run = runs[id];
  const position = run?.order ?? order.get(id);
  const status = run?.status;
  const url = run?.sent?.url ?? (req ? nodeUrl(req.url, overrides) : undefined);

  return (
    <div
      style={{ width: NODE_WIDTH }}
      className={cn(
        'group relative rounded-xl border bg-bg-elevated shadow-lg shadow-black/10 transition-[border-color,box-shadow]',
        status ? statusRing[status] : 'border-border',
        selected && 'ring-2 ring-accent/60 ring-offset-0',
        !req && 'border-error/60',
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-3 !w-3 !border-2 !border-bg-elevated !bg-text-muted transition-colors hover:!bg-accent"
      />

      {/* Header */}
      <div className="flex items-center gap-2 px-3 pb-1.5 pt-2.5">
        {position != null && (
          <span
            className="flex h-5 min-w-5 flex-shrink-0 items-center justify-center rounded-full bg-bg px-1 text-[10px] font-semibold tabular-nums text-text-muted"
            title="Execution order"
          >
            {position}
          </span>
        )}
        <span
          className={cn(
            'flex-shrink-0 font-mono text-[11px] font-bold',
            req ? methodColorClass(req.method) : 'text-error',
          )}
        >
          {req?.method ?? '???'}
        </span>
        <span className="min-w-0 flex-1 truncate text-13 font-medium text-text" title={req?.name}>
          {req?.name ?? 'Deleted request'}
        </span>
        {custom.length > 0 && (
          <span
            className="flex-shrink-0 text-accent"
            title={`Customized for this chain: ${custom.join(', ')}`}
            aria-label="Customized for this chain"
          >
            <PenLine size={11} />
          </span>
        )}
        <StatusIcon status={status} />
      </div>
      <div
        className="truncate px-3 font-mono text-[10.5px] text-text-muted"
        title={url}
      >
        {url ?? 'This request no longer exists'}
      </div>

      {/* Stage progress */}
      <div className="mt-2.5 flex gap-1 px-3" aria-hidden>
        {STAGES.map((s) => (
          <div
            key={s.key}
            title={`${s.label}: ${run ? run.stages[s.key] : 'not run'}`}
            className={cn(
              'h-1 flex-1 rounded-full transition-colors',
              run ? stageColor[run.stages[s.key]] : 'bg-border/60',
            )}
          />
        ))}
      </div>

      {/* Footer: result or hints */}
      <div className="flex min-h-[34px] items-center gap-2 px-3 py-2 text-[11px]">
        <NodeFooter run={run} running={running} extracts={extracts} />
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!h-3 !w-3 !border-2 !border-bg-elevated !bg-text-muted transition-colors hover:!bg-accent"
      />
    </div>
  );
}

function StatusIcon({ status }: { status?: NodeRun['status'] }) {
  switch (status) {
    case 'running':
      return <Loader2 size={14} className="flex-shrink-0 animate-spin text-accent" />;
    case 'success':
      return <CheckCircle2 size={14} className="flex-shrink-0 text-success" />;
    case 'failed':
      return <XCircle size={14} className="flex-shrink-0 text-error" />;
    case 'skipped':
      return <CircleSlash size={14} className="flex-shrink-0 text-text-muted" />;
    case 'queued':
      return <Clock size={13} className="flex-shrink-0 text-text-muted" />;
    default:
      return null;
  }
}

function NodeFooter({
  run,
  running,
  extracts,
}: {
  run?: NodeRun;
  running: boolean;
  extracts: ExtractRule[];
}) {
  const rules = extracts.filter((x) => x.path && x.variable);
  const varChips = (
    <div className="flex min-w-0 flex-wrap gap-1">
      {rules.slice(0, 2).map((x) => (
        <span
          key={x.id}
          className="inline-flex max-w-[110px] items-center gap-0.5 truncate rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] text-accent"
          title={`${x.path} → {{${x.variable}}}`}
        >
          <Variable size={9} className="flex-shrink-0" />
          {x.variable}
        </span>
      ))}
      {rules.length > 2 && <span className="text-[10px] text-text-muted">+{rules.length - 2}</span>}
    </div>
  );

  if (!run) {
    return rules.length ? varChips : <span className="text-text-muted">Not run yet</span>;
  }
  if (run.status === 'queued') {
    return <span className="text-text-muted">{running ? 'Waiting…' : 'Not run'}</span>;
  }
  if (run.status === 'running') {
    const stage = STAGES.find((s) => run.stages[s.key] === 'running');
    return <span className="text-accent">{stage ? `${stage.label}…` : 'Running…'}</span>;
  }
  if (run.status === 'skipped') {
    return (
      <span className="truncate text-text-muted" title={run.message}>
        Skipped
      </span>
    );
  }

  const meta = (
    <span className="flex items-center gap-2 text-text-muted">
      {run.statusCode != null && (
        <span className={cn('font-mono font-semibold', statusColorClass(run.statusCode))}>
          {run.statusCode}
        </span>
      )}
      {run.durationMs != null && (
        <span className="tabular-nums">{Math.round(run.durationMs)} ms</span>
      )}
      {run.sizeBytes != null && <span className="tabular-nums">{formatBytes(run.sizeBytes)}</span>}
    </span>
  );

  if (run.status === 'failed') {
    const stage = STAGES.find((s) => s.key === run.failedStage);
    return (
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1 text-error" title={run.message}>
          <AlertTriangle size={11} className="flex-shrink-0" />
          <span className="truncate">Failed at {stage?.label ?? 'unknown'}</span>
        </span>
        {meta}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
      {meta}
      {run.tests.length > 0 && (
        <span className="text-success">
          {run.tests.filter((t) => t.passed).length}/{run.tests.length} tests
        </span>
      )}
      {run.tests.length === 0 && run.extracted.length > 0 && (
        <span className="truncate font-mono text-[10px] text-accent">
          → {run.extracted.map((x) => x.variable).join(', ')}
        </span>
      )}
    </div>
  );
}

export const RequestNode = memo(RequestNodeImpl);
