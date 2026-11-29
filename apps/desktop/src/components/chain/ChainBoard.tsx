import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  getBezierPath,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type Node,
  type NodeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  CircleSlash,
  Eraser,
  LayoutGrid,
  MousePointerClick,
  Play,
  Square,
  X,
  XCircle,
} from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { useRequests } from '@/hooks/useData';
import { useHotkey } from '@/hooks/useHotkey';
import { useSelection } from '@/stores/selection';
import { useEffectiveTheme } from '@/stores/theme';
import { useChain } from '@/stores/chain';
import { cn, rowId } from '@/lib/util';
import {
  executionOrder,
  NODE_HEIGHT,
  NODE_WIDTH,
  tidyLayout,
  wouldCreateCycle,
} from '@/lib/chain/graph';
import { cancelRun, createRunHandle, runChain, type RunHandle } from '@/lib/chain/runner';
import {
  emptyBoard,
  type ChainBoard as Board,
  type ChainNode,
  type ExtractRule,
  type NodeRun,
  type RunSummary,
} from '@/lib/chain/types';

import {
  ChainBoardContext,
  RequestNode,
  type RequestMeta,
  type RequestNodeData,
} from './RequestNode';
import { NodeInspector } from './NodeInspector';
import { ChainSwitcher } from './ChainSwitcher';

const nodeTypes = { request: RequestNode };
const edgeTypes = { chain: ChainEdgeView };

/** Active run per chain — module level so Stop works after re-opening the board. */
const activeRuns = new Map<string, RunHandle>();

export function ChainBoard({ workspaceId }: { workspaceId: string }) {
  const chainId = useChain((s) => {
    const id = s.activeChain[workspaceId];
    return id && s.chains[id] ? id : null;
  });
  useEffect(() => {
    if (!chainId) useChain.getState().ensureActiveChain(workspaceId);
  }, [chainId, workspaceId]);
  if (!chainId) return null;
  // Keyed so switching chains starts React Flow (nodes, selection, viewport) fresh.
  return (
    <ReactFlowProvider key={chainId}>
      <ChainBoardInner workspaceId={workspaceId} chainId={chainId} />
    </ReactFlowProvider>
  );
}

function ChainBoardInner({ workspaceId, chainId }: { workspaceId: string; chainId: string }) {
  const theme = useEffectiveTheme();
  const qc = useQueryClient();
  const { screenToFlowPosition, fitView } = useReactFlow();
  const setMainView = useSelection((s) => s.setMainView);
  const selectRequest = useSelection((s) => s.selectRequest);

  const board = useChain((s) => s.chains[chainId]?.board) ?? EMPTY_BOARD;
  const updateBoard = useChain((s) => s.updateBoard);
  const runs = useChain((s) => s.runs[chainId]) ?? EMPTY_RUNS;
  const summary = useChain((s) => s.summaries[chainId]) ?? null;
  const running = useChain((s) => !!s.running[chainId]);

  const update = useCallback(
    (fn: (b: Board) => Board) => updateBoard(chainId, fn),
    [updateBoard, chainId],
  );

  const { data: requestRows } = useRequests(workspaceId);
  const requests = useMemo(() => {
    const m = new Map<string, RequestMeta>();
    for (const r of (requestRows ?? []) as RequestMeta[]) m.set(r.id, r);
    return m;
  }, [requestRows]);

  const order = useMemo(() => {
    const m = new Map<string, number>();
    executionOrder(board.nodes, board.edges).forEach((n, i) => m.set(n.id, i + 1));
    return m;
  }, [board.nodes, board.edges]);

  // ── Nodes: local React Flow state (keeps measured sizes + selection), with
  // id/position/data mirrored from the persisted board.
  const [rfNodes, setRfNodes] = useState<Node[]>(() => board.nodes.map((n) => toRfNode(n)));
  useEffect(() => {
    setRfNodes((prev) => mergeRfNodes(prev, board.nodes));
  }, [board.nodes]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      setRfNodes((nds) => applyNodeChanges(changes, nds));
      const moved = new Map<string, { x: number; y: number }>();
      const removed = new Set<string>();
      for (const c of changes) {
        if (c.type === 'position' && c.position) moved.set(c.id, c.position);
        if (c.type === 'remove') removed.add(c.id);
      }
      if (moved.size || removed.size) {
        update((b) => ({
          ...b,
          nodes: b.nodes
            .filter((n) => !removed.has(n.id))
            .map((n) => (moved.has(n.id) ? { ...n, ...moved.get(n.id)! } : n)),
          edges: b.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)),
        }));
      }
    },
    [update],
  );

  // ── Edges: derived from the board + last run.
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  const rfEdges = useMemo<Edge[]>(
    () =>
      board.edges.map((e) => {
        const src = runs[e.source]?.status;
        const tgt = runs[e.target]?.status;
        // A skipped target means this edge never carried the run forward.
        const color =
          tgt === 'skipped'
            ? 'rgb(var(--color-text-muted))'
            : src === 'success'
              ? 'rgb(var(--color-success))'
              : src === 'failed'
                ? 'rgb(var(--color-error))'
                : 'rgb(var(--color-text-muted))';
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: 'chain',
          selected: selectedEdges.has(e.id),
          animated: tgt === 'running',
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
          style: {
            stroke: tgt === 'running' ? 'rgb(var(--color-accent))' : color,
            strokeWidth: selectedEdges.has(e.id) ? 2.5 : 1.75,
            strokeDasharray:
              src === 'failed' || src === 'skipped' || tgt === 'skipped' ? '5 4' : undefined,
            opacity: src || !Object.keys(runs).length ? 1 : 0.55,
          },
        };
      }),
    [board.edges, runs, selectedEdges],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      const removed = new Set<string>();
      setSelectedEdges((prev) => {
        const next = new Set(prev);
        for (const c of changes) {
          if (c.type === 'select') {
            if (c.selected) next.add(c.id);
            else next.delete(c.id);
          }
          if (c.type === 'remove') next.delete(c.id);
        }
        return next;
      });
      for (const c of changes) if (c.type === 'remove') removed.add(c.id);
      if (removed.size) update((b) => ({ ...b, edges: b.edges.filter((e) => !removed.has(e.id)) }));
    },
    [update],
  );

  const isValidConnection = useCallback(
    (c: Connection | Edge) => !wouldCreateCycle(board.edges, c.source, c.target),
    [board.edges],
  );
  const onConnect = useCallback(
    (c: Connection) => {
      if (wouldCreateCycle(board.edges, c.source, c.target)) return;
      update((b) => ({
        ...b,
        edges: [...b.edges, { id: rowId('edge'), source: c.source, target: c.target }],
      }));
    },
    [board.edges, update],
  );

  // ── Drop requests (or a whole folder) from the sidebar.
  const [dragOver, setDragOver] = useState(false);
  // The drop lands where the last dragover was; the drop event's own
  // clientX/Y is not reliable for drags that started in another panel.
  const lastDragPoint = useRef<{ x: number; y: number } | null>(null);
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('text/plain')) return;
    e.preventDefault();
    // The sidebar drags with effectAllowed 'move'; anything else is refused.
    e.dataTransfer.dropEffect = 'move';
    lastDragPoint.current = { x: e.clientX, y: e.clientY };
    if (!dragOver) setDragOver(true);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const raw = e.dataTransfer.getData('text/plain');
    const point = lastDragPoint.current ?? { x: e.clientX, y: e.clientY };
    lastDragPoint.current = null;
    const at = screenToFlowPosition(point);
    const origin = { x: at.x - NODE_WIDTH / 2, y: at.y - NODE_HEIGHT / 2 };

    let ids: string[] = [];
    if (raw.startsWith('request:')) {
      ids = [raw.slice('request:'.length)];
    } else if (raw.startsWith('collection:')) {
      const colId = raw.slice('collection:'.length);
      ids = (
        (requestRows ?? []) as Array<
          RequestMeta & { collectionId: string | null; sortOrder?: number }
        >
      )
        .filter((r) => r.collectionId === colId)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        .map((r) => r.id);
    }
    ids = ids.filter((id) => requests.has(id));
    if (!ids.length) return;

    // A dropped folder lands as a linked row, in sidebar order.
    const added: ChainNode[] = ids.map((requestId, i) => ({
      id: rowId('node'),
      requestId,
      x: origin.x + i * (NODE_WIDTH + 90),
      y: origin.y,
      extracts: [],
    }));
    update((b) => ({
      ...b,
      nodes: [...b.nodes, ...added],
      edges: [
        ...b.edges,
        ...added
          .slice(1)
          .map((n, i) => ({ id: rowId('edge'), source: added[i]!.id, target: n.id })),
      ],
    }));
    if (added.length === 1) setSelectedId(added[0]!.id);
  };

  // ── Selection → inspector.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedNode = board.nodes.find((n) => n.id === selectedId) ?? null;
  useEffect(() => {
    setRfNodes((nds) =>
      nds.map((n) =>
        n.selected === (n.id === selectedId) ? n : { ...n, selected: n.id === selectedId },
      ),
    );
  }, [selectedId]);

  const removeNode = (id: string) => {
    update((b) => ({
      ...b,
      nodes: b.nodes.filter((n) => n.id !== id),
      edges: b.edges.filter((e) => e.source !== id && e.target !== id),
    }));
    if (selectedId === id) setSelectedId(null);
  };
  const openRequest = (requestId: string) => {
    if (requests.has(requestId)) selectRequest(requestId);
  };

  // ── Run.
  const setNodeRun = useChain((s) => s.setNodeRun);
  const clearRuns = useChain((s) => s.clearRuns);
  const setRunning = useChain((s) => s.setRunning);
  const setSummary = useChain((s) => s.setSummary);

  const run = useCallback(async () => {
    if (useChain.getState().running[chainId]) return;
    const current = useChain.getState().chains[chainId]?.board;
    if (!current?.nodes.length) return;
    clearRuns(chainId);
    setRunning(chainId, true);
    const handle = createRunHandle();
    activeRuns.set(chainId, handle);
    const names = new Map([...requests.values()].map((r) => [r.id, r.name]));
    try {
      const s = await runChain(current, names, handle, (id, r) => setNodeRun(chainId, id, r));
      setSummary(chainId, s);
    } finally {
      activeRuns.delete(chainId);
      setRunning(chainId, false);
      // Scripts / extract rules may have written env vars + globals, and
      // every send recorded a history row.
      qc.invalidateQueries({ queryKey: ['environments', workspaceId] });
      qc.invalidateQueries({ queryKey: ['globals'] });
      qc.invalidateQueries({ queryKey: ['history', workspaceId] });
    }
  }, [workspaceId, chainId, requests, clearRuns, setRunning, setNodeRun, setSummary, qc]);

  const stop = () => {
    const h = activeRuns.get(chainId);
    if (h) void cancelRun(h);
  };

  useHotkey('mod+enter', () => void run(), { allowInInputs: true });

  const tidy = () => {
    update((b) => ({ ...b, nodes: tidyLayout(b.nodes, b.edges) }));
    requestAnimationFrame(() => fitView({ padding: 0.2, duration: 300 }));
  };

  // Fit only when opening a board that has nodes but no saved viewport —
  // never later, or dropping the first node would yank the view around.
  const [fitOnOpen] = useState(() => !board.viewport && board.nodes.length > 0);

  const ctx = useMemo(() => ({ requests, runs, order, running }), [requests, runs, order, running]);
  const hasRuns = Object.keys(runs).length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {/* Toolbar */}
      <div className="flex h-11 flex-shrink-0 items-center gap-3 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <ChainSwitcher workspaceId={workspaceId} chainId={chainId} />
          <span className="rounded-full bg-bg-elevated px-1.5 py-0.5 text-[10px] tabular-nums text-text-muted">
            {board.nodes.length} request{board.nodes.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="h-4 w-px bg-border" />

        <Toggle
          checked={board.stopOnFailure}
          disabled={running}
          onChange={(v) => update((b) => ({ ...b, stopOnFailure: v }))}
          label="Stop on failure"
          title="Stop the whole run at the first failure. When off, only requests connected after the failed one are skipped."
        />
        <Toggle
          checked={board.failOnHttpError}
          disabled={running}
          onChange={(v) => update((b) => ({ ...b, failOnHttpError: v }))}
          label="4xx/5xx = fail"
          title="Treat HTTP error status codes as failures"
        />

        <div className="flex-1" />

        {summary && !running && <SummaryChips summary={summary} />}

        <Button
          size="sm"
          variant="ghost"
          onClick={tidy}
          disabled={running || board.nodes.length < 2}
          title="Arrange left to right"
        >
          <LayoutGrid size={13} />
          Tidy up
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => clearRuns(chainId)}
          disabled={running || !hasRuns}
          title="Clear run results"
        >
          <Eraser size={13} />
          Clear
        </Button>
        {running ? (
          <Button size="sm" variant="danger" onClick={stop}>
            <Square size={11} className="fill-current" />
            Stop
          </Button>
        ) : (
          <Button
            size="sm"
            variant="primary"
            onClick={() => void run()}
            disabled={!board.nodes.length}
            title="Run chain (⌘↵)"
          >
            <Play size={12} className="fill-current" />
            Run chain
          </Button>
        )}
        <button
          type="button"
          onClick={() => setMainView('requests')}
          className="rounded p-1.5 text-text-muted hover:bg-bg-elevated hover:text-text"
          title="Back to requests"
          aria-label="Close chain board"
        >
          <X size={14} />
        </button>
      </div>

      {running && (
        <div className="relative h-0.5 overflow-hidden bg-accent/10">
          <div className="volt-indeterminate-bar absolute inset-y-0 w-1/4 bg-accent" />
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div
          className="relative min-w-0 flex-1"
          onDragOver={onDragOver}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null))
              setDragOver(false);
          }}
          onDrop={onDrop}
        >
          <ChainBoardContext.Provider value={ctx}>
            <ReactFlow
              className="volt-chain"
              colorMode={theme}
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              onNodeClick={(_, n) => setSelectedId(n.id)}
              onNodeDoubleClick={(_, n) => openRequest((n.data as RequestNodeData).requestId)}
              onPaneClick={() => setSelectedId(null)}
              defaultViewport={board.viewport}
              fitView={fitOnOpen}
              fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
              onMoveEnd={(_, vp) => update((b) => ({ ...b, viewport: vp }))}
              deleteKeyCode={running ? null : ['Backspace', 'Delete']}
              minZoom={0.25}
              maxZoom={1.75}
              connectionRadius={28}
              proOptions={{ hideAttribution: true }}
              defaultEdgeOptions={{ type: 'chain' }}
            >
              <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} />
              <Controls showInteractive={false} position="bottom-left" />
              {board.nodes.length > 3 && (
                <MiniMap
                  position="bottom-right"
                  pannable
                  zoomable
                  nodeBorderRadius={8}
                  nodeColor={(n) => miniMapColor(runs[n.id])}
                />
              )}
            </ReactFlow>
          </ChainBoardContext.Provider>

          {board.nodes.length === 0 && <EmptyBoard />}

          {dragOver && (
            <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-accent/60 bg-accent/5">
              <span className="rounded-full bg-bg-elevated px-3 py-1.5 text-xs font-medium text-text shadow-lg">
                Drop to add to the chain
              </span>
            </div>
          )}
        </div>

        {selectedNode && (
          <NodeInspector
            key={selectedNode.id}
            node={selectedNode}
            meta={requests.get(selectedNode.requestId)}
            run={runs[selectedNode.id]}
            running={running}
            onChangeExtracts={(extracts: ExtractRule[]) =>
              update((b) => ({
                ...b,
                nodes: b.nodes.map((n) => (n.id === selectedNode.id ? { ...n, extracts } : n)),
              }))
            }
            onDelete={() => removeNode(selectedNode.id)}
            onOpenRequest={() => openRequest(selectedNode.requestId)}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  );
}

const EMPTY_RUNS: Record<string, NodeRun> = {};
const EMPTY_BOARD: Board = emptyBoard();

function toRfNode(n: ChainNode, prev?: Node): Node {
  const data: RequestNodeData =
    prev &&
    (prev.data as RequestNodeData).requestId === n.requestId &&
    (prev.data as RequestNodeData).extracts === n.extracts
      ? (prev.data as RequestNodeData)
      : { requestId: n.requestId, extracts: n.extracts };
  const position =
    prev && prev.position.x === n.x && prev.position.y === n.y ? prev.position : { x: n.x, y: n.y };
  if (prev && prev.data === data && prev.position === position) return prev;
  return { ...(prev ?? {}), id: n.id, type: 'request', position, data };
}

function mergeRfNodes(prev: Node[], nodes: ChainNode[]): Node[] {
  const byId = new Map(prev.map((n) => [n.id, n]));
  const next = nodes.map((n) => toRfNode(n, byId.get(n.id)));
  return next.length === prev.length && next.every((n, i) => n === prev[i]) ? prev : next;
}

function miniMapColor(run: NodeRun | undefined) {
  switch (run?.status) {
    case 'success':
      return 'rgb(var(--color-success))';
    case 'failed':
      return 'rgb(var(--color-error))';
    case 'running':
      return 'rgb(var(--color-accent))';
    default:
      return 'rgb(var(--color-text-muted) / 0.5)';
  }
}

/** Bezier edge with a remove button at its midpoint while selected. */
function ChainEdgeView(props: EdgeProps) {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerEnd,
    style,
    selected,
  } = props;
  const { deleteElements } = useReactFlow();
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  });
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={18} />
      {selected && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="nodrag nopan absolute flex h-5 w-5 items-center justify-center rounded-full border border-border bg-bg-elevated text-text-muted shadow hover:border-error hover:text-error"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'all',
            }}
            onClick={() => void deleteElements({ edges: [{ id }] })}
            title="Remove connection"
            aria-label="Remove connection"
          >
            <X size={11} />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  title,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-1.5 text-[11px] text-text-muted hover:text-text disabled:opacity-50"
    >
      <span
        className={cn(
          'relative inline-flex h-3.5 w-6 flex-shrink-0 rounded-full transition-colors',
          checked ? 'bg-accent' : 'bg-border',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 h-2.5 w-2.5 rounded-full bg-bg shadow transition-transform',
            checked ? 'translate-x-3' : 'translate-x-0.5',
          )}
        />
      </span>
      {label}
    </button>
  );
}

function SummaryChips({ summary }: { summary: RunSummary }) {
  return (
    <div className="flex items-center gap-1.5 text-[11px]">
      {summary.cancelled && (
        <span className="rounded-full bg-warning/15 px-2 py-0.5 font-medium text-warning">
          Stopped
        </span>
      )}
      <span className="flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-success">
        <CheckCircle2 size={11} /> {summary.passed}
      </span>
      {summary.failed > 0 && (
        <span className="flex items-center gap-1 rounded-full bg-error/10 px-2 py-0.5 text-error">
          <XCircle size={11} /> {summary.failed}
        </span>
      )}
      {summary.skipped > 0 && (
        <span className="flex items-center gap-1 rounded-full bg-bg-elevated px-2 py-0.5 text-text-muted">
          <CircleSlash size={11} /> {summary.skipped}
        </span>
      )}
      <span className="tabular-nums text-text-muted">
        {summary.totalMs >= 1000
          ? `${(summary.totalMs / 1000).toFixed(1)} s`
          : `${summary.totalMs} ms`}
      </span>
    </div>
  );
}

function EmptyBoard() {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-accent/10 text-accent">
          <MousePointerClick size={20} />
        </div>
        <p className="text-sm font-medium text-text">Drag requests here from the sidebar</p>
        <p className="mt-1.5 text-xs leading-relaxed text-text-muted">
          Connect a request&apos;s right handle to another&apos;s left handle to run them in order.
          Drop a folder to add all of its requests as a sequence.
        </p>
      </div>
    </div>
  );
}
