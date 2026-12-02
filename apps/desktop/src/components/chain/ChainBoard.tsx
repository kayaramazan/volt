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
import { CHAIN_BOARD_MAX_NODES, CHAIN_BOARDS_MAX_PER_WORKSPACE } from '@volt/shared';
import {
  AlertTriangle,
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
import { flushChainSaves, useChain } from '@/stores/chain';
import { useModals } from '@/stores/modals';
import { onVoltEvent } from '@/lib/volt-api';
import { handOverNotice } from '@/lib/chain/legacy-import';
import { boardEditFromNodeChanges } from '@/lib/chain/board-changes';
import { cn, rowId } from '@/lib/util';
import {
  executionOrder,
  NODE_HEIGHT,
  NODE_WIDTH,
  tidyLayout,
  wouldCreateCycle,
} from '@/lib/chain/graph';
import { startChainRun, stopChainRun } from '@/lib/chain/execute';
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
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { showReadOnlyHint } from '@/stores/readonly';

const nodeTypes = { request: RequestNode };
const edgeTypes = { chain: ChainEdgeView };

export function ChainBoard({ workspaceId }: { workspaceId: string }) {
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const listed = useChain((s) => !!s.lists[workspaceId]);
  const empty = useChain((s) => s.lists[workspaceId]?.length === 0);
  const chainId = useChain((s) => {
    const id = s.activeChain[workspaceId];
    return id && s.lists[workspaceId]?.some((c) => c.id === id) ? id : null;
  });
  const loaded = useChain((s) => (chainId ? !!s.chains[chainId] : false));
  const failed = useChain((s) => (chainId ? !!s.loadError[chainId] : false));
  // The list waits for the hand-over, so its outcome is known once `listed`.
  // Shown on the first panel open of the session only, until dismissed.
  const [importStrip, setImportStrip] = useState<string | 'unknown' | null>('unknown');
  useEffect(() => {
    if (!listed || importStrip !== 'unknown') return;
    const text = importStripSeen ? null : handOverNotice();
    importStripSeen = true;
    setImportStrip(text);
  }, [listed, importStrip]);
  const showImportStrip = importStrip !== 'unknown' && importStrip !== null;

  // F3-02: summaries when the panel opens (and on workspace switch); while it
  // is open, pulls and restores refresh the list and the changed open boards.
  // Pending saves are flushed when the panel closes.
  useEffect(() => {
    const store = useChain.getState();
    void store.refreshList(workspaceId).catch((e: unknown) => console.warn('[chain] list failed:', e));
    const off = onVoltEvent((event) => {
      const e = event as { type?: string; table?: string; workspaceId?: string; rowId?: string };
      if (e.workspaceId !== workspaceId || e.table !== 'chain_board') return;
      if (e.type === 'data:changed') void useChain.getState().refreshList(workspaceId).catch(() => undefined);
      if (e.type === 'sync:conflictDetected' && e.rowId) void useChain.getState().onConflict(e.rowId);
    });
    return () => {
      off();
      void flushChainSaves();
    };
  }, [workspaceId]);

  useEffect(() => {
    if (listed && !chainId) void useChain.getState().ensureActiveChain(workspaceId, !readOnly);
  }, [listed, chainId, workspaceId, readOnly]);
  useEffect(() => {
    if (chainId && !loaded && !failed) void useChain.getState().openChain(chainId);
  }, [chainId, loaded, failed]);

  const strip = showImportStrip ? (
    <ImportFailedStrip text={importStrip} onDismiss={() => setImportStrip(null)} />
  ) : null;

  if (failed && chainId) {
    return (
      <BoardMessage strip={strip} workspaceId={workspaceId} chainId={chainId}>
        <div className="flex items-center gap-2 rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
          Couldn&apos;t open this chain.
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              useChain.setState((s) => ({ loadError: { ...s.loadError, [chainId]: false } }));
            }}
          >
            Retry
          </Button>
        </div>
      </BoardMessage>
    );
  }
  if (empty && readOnly) {
    return (
      <BoardMessage strip={strip} workspaceId={workspaceId} chainId={null}>
        <p className="text-xs text-text-muted">No chains in this workspace yet.</p>
      </BoardMessage>
    );
  }
  if (!chainId || !loaded) {
    return (
      <BoardMessage strip={strip} workspaceId={workspaceId} chainId={chainId}>
        <p className="text-xs text-text-muted">Loading chain…</p>
      </BoardMessage>
    );
  }
  // Keyed so switching chains starts React Flow (nodes, selection, viewport) fresh.
  return (
    <div className="flex h-full min-h-0 flex-col">
      {strip}
      <div className="min-h-0 flex-1">
        <ReactFlowProvider key={chainId}>
          <ChainBoardInner workspaceId={workspaceId} chainId={chainId} />
        </ReactFlowProvider>
      </div>
    </div>
  );
}

/** The hand-over failure strip is offered on the first chain panel open of a session only. */
let importStripSeen = false;

/**
 * Loading, error and empty states. The header (switcher and close) stays, so
 * the user can pick another chain or leave the panel while a board is loading
 * or failed to open.
 */
function BoardMessage({
  strip,
  workspaceId,
  chainId,
  children,
}: {
  strip: React.ReactNode;
  workspaceId: string;
  chainId: string | null;
  children: React.ReactNode;
}) {
  const setMainView = useSelection((s) => s.setMainView);
  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex h-11 flex-shrink-0 items-center gap-3 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          {chainId && <ChainSwitcher workspaceId={workspaceId} chainId={chainId} />}
        </div>
        <div className="flex-1" />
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
      {strip}
      <div className="flex flex-1 items-center justify-center">{children}</div>
    </div>
  );
}

function ImportFailedStrip({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  return (
    <div role="status" className="flex items-center gap-2 border-b border-border bg-bg-elevated px-3 py-2 text-xs text-text-muted">
      <span className="flex-1">{text}</span>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded p-1 text-text-muted hover:bg-bg hover:text-text"
        aria-label="Dismiss"
        title="Dismiss"
      >
        <X size={13} />
      </button>
    </div>
  );
}

/** "Updated by a teammate…" strip under the chain header (one at a time). */
function NoticeStrip({ workspaceId, chainId }: { workspaceId: string; chainId: string }) {
  const notice = useChain((s) => (s.notice?.chainId === chainId ? s.notice.kind : null));
  const openModal = useModals((s) => s.open);
  if (!notice) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-warning/40 bg-warning/10 px-3 py-1.5 text-xs"
    >
      <AlertTriangle size={14} className="shrink-0 text-warning" />
      <span className="flex-1 text-text">
        {notice === 'conflict'
          ? 'Updated by a teammate. Your changes are in Conflicts.'
          : 'Updated by a teammate. Your last edit was not saved.'}
      </span>
      {notice === 'conflict' && (
        <Button size="sm" variant="ghost" onClick={() => openModal({ kind: 'conflicts', workspaceId })}>
          Open Conflicts
        </Button>
      )}
      <button
        type="button"
        onClick={() => useChain.getState().dismissNotice()}
        className="rounded p-1 text-text-muted hover:bg-bg hover:text-text"
        aria-label="Dismiss"
        title="Dismiss"
      >
        <X size={13} />
      </button>
    </div>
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
  const tooLarge = useChain((s) => !!s.tooLarge[chainId]);
  const overCap = board.nodes.length > CHAIN_BOARD_MAX_NODES;
  // Device-only copy within the caps: the workspace's 200 synced boards are taken.
  const deviceOnly = useChain((s) => !!s.lists[workspaceId]?.find((x) => x.id === chainId)?.localOnly);
  const setViewport = useChain((s) => s.setViewport);
  // Read once on mount: React Flow owns the viewport afterwards.
  const [initialViewport] = useState(() => useChain.getState().chains[chainId]?.viewport ?? undefined);
  const runs = useChain((s) => s.runs[chainId]) ?? EMPTY_RUNS;
  const summary = useChain((s) => s.summaries[chainId]) ?? null;
  const running = useChain((s) => !!s.running[chainId]);

  // F1-02: view-only workspace. Pan/zoom/select/inspect and Run work; board
  // edits are no-ops that re-show the hint. The viewport is not an edit.
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const update = useCallback(
    (fn: (b: Board) => Board) => {
      if (readOnly) {
        showReadOnlyHint();
        return;
      }
      updateBoard(chainId, fn);
    },
    [updateBoard, chainId, readOnly],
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
      // F3-02: a drag moves the node in React Flow only; the board changes
      // (and saves) once, on drop.
      const edit = boardEditFromNodeChanges(changes);
      if (edit && !readOnly) update(edit);
    },
    [update, readOnly],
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
  const clearRuns = useChain((s) => s.clearRuns);
  const run = useCallback(() => startChainRun(chainId, qc), [chainId, qc]);
  const stop = () => stopChainRun(chainId);

  useHotkey('mod+enter', () => void run(), { allowInInputs: true });

  const tidy = () => {
    update((b) => ({ ...b, nodes: tidyLayout(b.nodes, b.edges) }));
    requestAnimationFrame(() => fitView({ padding: 0.2, duration: 300 }));
  };

  // Fit only when opening a board that has nodes but no saved viewport —
  // never later, or dropping the first node would yank the view around.
  const [fitOnOpen] = useState(() => !initialViewport && board.nodes.length > 0);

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
          disabled={running || readOnly}
          onChange={(v) => update((b) => ({ ...b, stopOnFailure: v }))}
          label="Stop on failure"
          title="Stop the whole run at the first failure. When off, only requests connected after the failed one are skipped."
        />
        <Toggle
          checked={board.failOnHttpError}
          disabled={running || readOnly}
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
          disabled={running || readOnly || board.nodes.length < 2}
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

      <NoticeStrip workspaceId={workspaceId} chainId={chainId} />
      {tooLarge ? (
        <div className="border-b border-error/30 bg-error/10 px-3 py-1.5 text-xs text-error" role="status">
          This chain is too large to sync (max {CHAIN_BOARD_MAX_NODES} nodes). Remove some nodes to save changes.
        </div>
      ) : (
        overCap && (
          // A pre-F3-02 board imported over the caps: kept on this device, not synced.
          <div className="border-b border-error/30 bg-error/10 px-3 py-1.5 text-xs text-error" role="status">
            This chain is over the sync limit (max {CHAIN_BOARD_MAX_NODES} nodes), so it stays on this device. Remove
            some nodes to sync it.
          </div>
        )
      )}
      {!tooLarge && !overCap && deviceOnly && !readOnly && (
        <div className="border-b border-error/30 bg-error/10 px-3 py-1.5 text-xs text-error" role="status">
          This workspace already syncs the maximum of {CHAIN_BOARDS_MAX_PER_WORKSPACE} chains, so this one stays on this
          device. It syncs when you save it after a chain is deleted.
        </div>
      )}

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
              nodesDraggable={!readOnly}
              nodesConnectable={!readOnly}
              isValidConnection={isValidConnection}
              onNodeClick={(_, n) => setSelectedId(n.id)}
              onNodeDoubleClick={(_, n) => openRequest((n.data as RequestNodeData).requestId)}
              onPaneClick={() => setSelectedId(null)}
              defaultViewport={initialViewport}
              fitView={fitOnOpen}
              fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
              // Pan/zoom stays on this device: never a change, never synced.
              onMoveEnd={(_, vp) => setViewport(chainId, vp)}
              deleteKeyCode={running || readOnly ? null : ['Backspace', 'Delete']}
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
            workspaceId={workspaceId}
            node={selectedNode}
            meta={requests.get(selectedNode.requestId)}
            run={runs[selectedNode.id]}
            // F1-02: the inspector's edit controls lock the same way as during a run.
            running={running || readOnly}
            onChangeExtracts={(extracts: ExtractRule[]) =>
              update((b) => ({
                ...b,
                nodes: b.nodes.map((n) => (n.id === selectedNode.id ? { ...n, extracts } : n)),
              }))
            }
            onChangeOverrides={(overrides) =>
              update((b) => ({
                ...b,
                nodes: b.nodes.map((n) => (n.id === selectedNode.id ? { ...n, overrides } : n)),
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
    (prev.data as RequestNodeData).extracts === n.extracts &&
    (prev.data as RequestNodeData).overrides === n.overrides
      ? (prev.data as RequestNodeData)
      : { requestId: n.requestId, extracts: n.extracts, overrides: n.overrides };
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
