// Renderer half of the MCP chain tools (main half: electron/core/mcp/chain-bridge.ts
// and the chain tools in electron/core/mcp/tools.ts).
//
// Main validates inputs and request ids, then forwards one operation here;
// these handlers apply it to the chain store, so an open board updates live.
// Results are plain JSON. Main adds request names / methods / URLs.

import type { QueryClient } from '@tanstack/react-query';

import { rowId } from '@/lib/util';
import { useChain, chainsOf, type SavedChain } from '@/stores/chain';
import { useSelection } from '@/stores/selection';

import { startChainRun, stopChainRun } from './execute';
import { NODE_HEIGHT, NODE_WIDTH, executionOrder, tidyLayout, wouldCreateCycle } from './graph';
import {
  STAGES,
  overriddenFields,
  type ChainBoard,
  type ChainNode,
  type NodeRun,
} from './types';

export class ChainOpError extends Error {}

type Args = Record<string, unknown>;
type ExtractInput = { path: string; variable: string };
type StepInput = { requestId: string; extracts?: ExtractInput[]; dependsOn?: number[] };

const COL_GAP = 90;
const ROW_GAP = 36;

// ─── Helpers ────────────────────────────────────────────────

function requireChain(chainId: unknown): SavedChain {
  const c = useChain.getState().chains[String(chainId)];
  if (!c) throw new ChainOpError(`Chain not found: ${String(chainId)}`);
  return c;
}

function requireIdle(c: SavedChain) {
  if (useChain.getState().running[c.id]) {
    throw new ChainOpError(`Chain "${c.name}" is running. Wait for it to finish or call stop_chain first.`);
  }
}

function requireStep(c: SavedChain, stepId: unknown): ChainNode {
  const n = c.board.nodes.find((x) => x.id === stepId);
  if (!n) throw new ChainOpError(`Step not found in chain "${c.name}": ${String(stepId)}`);
  return n;
}

const toRules = (xs: ExtractInput[] | undefined) =>
  (xs ?? []).map((x) => ({ id: rowId('ex'), path: x.path.trim(), variable: x.variable.trim() }));

/** Next to its parents (or below everything), nudged down until it doesn't overlap. */
function placeNode(board: ChainBoard, parents: ChainNode[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  if (parents.length) {
    x = Math.max(...parents.map((p) => p.x)) + NODE_WIDTH + COL_GAP;
    y = Math.min(...parents.map((p) => p.y));
  } else if (board.nodes.length) {
    x = Math.min(...board.nodes.map((n) => n.x));
    y = Math.max(...board.nodes.map((n) => n.y)) + NODE_HEIGHT + ROW_GAP;
  }
  const overlaps = () =>
    board.nodes.some(
      (n) => Math.abs(n.x - x) < NODE_WIDTH + 20 && Math.abs(n.y - y) < NODE_HEIGHT + 20,
    );
  for (let i = 0; i < 100 && overlaps(); i++) y += NODE_HEIGHT + ROW_GAP;
  return { x, y };
}

/** Keep the user's board on the chain they were looking at. */
function keepActive(workspaceId: string, fn: () => string | null): string | null {
  const before = useChain.getState().activeChain[workspaceId];
  const id = fn();
  if (before && useChain.getState().chains[before]) {
    useChain.getState().setActiveChain(workspaceId, before);
  }
  return id;
}

// ─── Serialisers ────────────────────────────────────────────

function compactRun(run: NodeRun, bodyMaxChars: number) {
  const failures = run.tests.filter((t) => !t.passed && !t.skipped);
  const logs = [...run.preLogs, ...run.postLogs];
  const body = run.response?.bodyText ?? null;
  return {
    status: run.status,
    ...(run.failedStage && {
      failedStage: STAGES.find((s) => s.key === run.failedStage)?.label ?? run.failedStage,
    }),
    ...(run.message && { message: run.message }),
    ...(run.sent && { sent: run.sent }),
    ...(run.statusCode != null && { statusCode: run.statusCode, statusText: run.statusText }),
    ...(run.durationMs != null && { durationMs: Math.round(run.durationMs) }),
    ...(run.sizeBytes != null && { sizeBytes: run.sizeBytes }),
    stages: Object.fromEntries(STAGES.map((s) => [s.label, run.stages[s.key]])),
    ...(run.tests.length && {
      tests: {
        passed: run.tests.filter((t) => t.passed).length,
        failed: failures.length,
        ...(failures.length && {
          failures: failures.map((t) => ({ name: t.name, error: t.error ?? null })),
        }),
      },
    }),
    ...(run.extracted.length && { extracted: run.extracted }),
    ...(logs.length && { logs: logs.slice(-50) }),
    ...(bodyMaxChars > 0 &&
      body != null && {
        responseBody: body.slice(0, bodyMaxChars),
        ...((body.length > bodyMaxChars || run.response?.truncated) && { responseBodyTruncated: true }),
      }),
  };
}

function describeChain(c: SavedChain, opts: { bodyMaxChars?: number } = {}) {
  const { runs, summaries, running, activeChain } = useChain.getState();
  const nodeRuns = runs[c.id] ?? {};
  const order = executionOrder(c.board.nodes, c.board.edges);
  const parents = new Map<string, string[]>();
  for (const e of c.board.edges) parents.set(e.target, [...(parents.get(e.target) ?? []), e.source]);
  const hasRun = Object.keys(nodeRuns).length > 0;
  return {
    id: c.id,
    workspaceId: c.workspaceId,
    name: c.name,
    isActive: activeChain[c.workspaceId] === c.id,
    running: !!running[c.id],
    settings: {
      stopOnFailure: c.board.stopOnFailure,
      failOnHttpError: c.board.failOnHttpError,
    },
    steps: order.map((n, i) => ({
      id: n.id,
      order: i + 1,
      requestId: n.requestId,
      runsAfter: parents.get(n.id) ?? [],
      extracts: n.extracts.map(({ path, variable }) => ({ path, variable })),
      ...(overriddenFields(n.overrides).length && {
        // Edited on the board for this chain only; the saved request has other values.
        customizedForChain: overriddenFields(n.overrides),
      }),
      ...(nodeRuns[n.id] && { lastRun: compactRun(nodeRuns[n.id]!, opts.bodyMaxChars ?? 0) }),
    })),
    connections: c.board.edges.map((e) => ({ id: e.id, from: e.source, to: e.target })),
    ...(hasRun && { lastRunSummary: summaries[c.id] ?? null }),
    createdAt: new Date(c.createdAt).toISOString(),
    updatedAt: new Date(c.updatedAt).toISOString(),
  };
}

// ─── Operations ─────────────────────────────────────────────

export async function runChainOp(op: string, a: Args, qc: QueryClient): Promise<unknown> {
  const store = useChain.getState();
  switch (op) {
    case 'list': {
      const workspaceId = String(a.workspaceId);
      const { running, summaries, activeChain } = store;
      return {
        chains: chainsOf(store.chains, workspaceId).map((c) => ({
          id: c.id,
          name: c.name,
          stepCount: c.board.nodes.length,
          connectionCount: c.board.edges.length,
          isActive: activeChain[workspaceId] === c.id,
          running: !!running[c.id],
          lastRunSummary: summaries[c.id] ?? null,
          updatedAt: new Date(c.updatedAt).toISOString(),
        })),
      };
    }

    case 'get':
      return describeChain(requireChain(a.chainId), { bodyMaxChars: Number(a.bodyMaxChars ?? 0) });

    case 'create': {
      const workspaceId = String(a.workspaceId);
      const steps = (a.steps as StepInput[] | undefined) ?? [];
      const nodes: ChainNode[] = steps.map((s) => ({
        id: rowId('node'),
        requestId: s.requestId,
        x: 0,
        y: 0,
        extracts: toRules(s.extracts),
      }));
      // No dependsOn anywhere → a straight line in the given order.
      const explicit = steps.some((s) => s.dependsOn !== undefined);
      const edges = explicit
        ? steps.flatMap((s, i) =>
            [...new Set(s.dependsOn ?? [])].map((p) => {
              if (!Number.isInteger(p) || p < 0 || p >= i) {
                throw new ChainOpError(
                  i === 0
                    ? 'steps[0].dependsOn: the first step cannot depend on another step'
                    : `steps[${i}].dependsOn: ${p} must be the index of an earlier step (0–${i - 1})`,
                );
              }
              return { id: rowId('edge'), source: nodes[p]!.id, target: nodes[i]!.id };
            }),
          )
        : nodes.slice(1).map((n, i) => ({ id: rowId('edge'), source: nodes[i]!.id, target: n.id }));
      // Create only after the input is known to be valid (no stray empty chains).
      const id = keepActive(workspaceId, () =>
        store.createChain(workspaceId, a.name as string | undefined),
      )!;
      useChain.getState().updateBoard(id, (b) => ({
        ...b,
        nodes: tidyLayout(nodes, edges),
        edges,
        ...(typeof a.stopOnFailure === 'boolean' && { stopOnFailure: a.stopOnFailure }),
        ...(typeof a.failOnHttpError === 'boolean' && { failOnHttpError: a.failOnHttpError }),
      }));
      if (a.open) openChain(requireChain(id));
      return describeChain(requireChain(id));
    }

    case 'update': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      if (typeof a.name === 'string') store.renameChain(c.id, a.name);
      if (typeof a.stopOnFailure === 'boolean' || typeof a.failOnHttpError === 'boolean') {
        store.updateBoard(c.id, (b) => ({
          ...b,
          ...(typeof a.stopOnFailure === 'boolean' && { stopOnFailure: a.stopOnFailure }),
          ...(typeof a.failOnHttpError === 'boolean' && { failOnHttpError: a.failOnHttpError }),
        }));
      }
      if (a.tidy) store.updateBoard(c.id, (b) => ({ ...b, nodes: tidyLayout(b.nodes, b.edges) }));
      return describeChain(requireChain(c.id));
    }

    case 'delete': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      store.deleteChain(c.id);
      return { deleted: true, id: c.id, name: c.name };
    }

    case 'duplicate': {
      const c = requireChain(a.chainId);
      const id = keepActive(c.workspaceId, () => store.duplicateChain(c.id));
      if (!id) throw new ChainOpError(`Could not duplicate chain ${c.id}`);
      if (typeof a.name === 'string') useChain.getState().renameChain(id, a.name);
      return describeChain(requireChain(id));
    }

    case 'addStep': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      const order = executionOrder(c.board.nodes, c.board.edges);
      // Omitted → after the current last step; [] → unconnected.
      const afterIds =
        a.after === undefined ? (order.length ? [order[order.length - 1]!.id] : []) : (a.after as string[]);
      const parents = [...new Set(afterIds)].map((pid) => requireStep(c, pid));
      const node: ChainNode = {
        id: rowId('node'),
        requestId: String(a.requestId),
        ...placeNode(c.board, parents),
        extracts: toRules(a.extracts as ExtractInput[] | undefined),
      };
      store.updateBoard(c.id, (b) => ({
        ...b,
        nodes: [...b.nodes, node],
        edges: [
          ...b.edges,
          ...parents.map((p) => ({ id: rowId('edge'), source: p.id, target: node.id })),
        ],
      }));
      return { stepId: node.id, chain: describeChain(requireChain(c.id)) };
    }

    case 'updateStep': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      const n = requireStep(c, a.stepId);
      store.updateBoard(c.id, (b) => ({
        ...b,
        nodes: b.nodes.map((x) =>
          x.id !== n.id
            ? x
            : {
                ...x,
                // Chain-only data belongs to the old request, so it goes with it.
                ...(typeof a.requestId === 'string' &&
                  a.requestId !== x.requestId && { requestId: a.requestId, overrides: undefined }),
                ...(Array.isArray(a.extracts) && { extracts: toRules(a.extracts as ExtractInput[]) }),
              },
        ),
      }));
      return describeChain(requireChain(c.id));
    }

    case 'removeStep': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      const n = requireStep(c, a.stepId);
      // Optionally keep the flow intact: parents → children.
      const reconnect = a.reconnect !== false;
      store.updateBoard(c.id, (b) => {
        const ins = b.edges.filter((e) => e.target === n.id).map((e) => e.source);
        const outs = b.edges.filter((e) => e.source === n.id).map((e) => e.target);
        let edges = b.edges.filter((e) => e.source !== n.id && e.target !== n.id);
        if (reconnect) {
          for (const s of ins) {
            for (const t of outs) {
              if (!wouldCreateCycle(edges, s, t)) edges = [...edges, { id: rowId('edge'), source: s, target: t }];
            }
          }
        }
        return { ...b, nodes: b.nodes.filter((x) => x.id !== n.id), edges };
      });
      return describeChain(requireChain(c.id));
    }

    case 'connect': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      const from = requireStep(c, a.from);
      const to = requireStep(c, a.to);
      if (from.id === to.id) throw new ChainOpError('A step cannot run after itself');
      if (c.board.edges.some((e) => e.source === from.id && e.target === to.id)) {
        return describeChain(c); // already connected: idempotent
      }
      if (wouldCreateCycle(c.board.edges, from.id, to.id)) {
        throw new ChainOpError(
          `Connecting ${from.id} → ${to.id} would create a cycle (${to.id} already runs before ${from.id})`,
        );
      }
      store.updateBoard(c.id, (b) => ({
        ...b,
        edges: [...b.edges, { id: rowId('edge'), source: from.id, target: to.id }],
      }));
      return describeChain(requireChain(c.id));
    }

    case 'disconnect': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      const match = (e: { id: string; source: string; target: string }) =>
        a.connectionId ? e.id === a.connectionId : e.source === a.from && e.target === a.to;
      if (!c.board.edges.some(match)) throw new ChainOpError('No such connection in this chain');
      store.updateBoard(c.id, (b) => ({ ...b, edges: b.edges.filter((e) => !match(e)) }));
      return describeChain(requireChain(c.id));
    }

    case 'run': {
      const c = requireChain(a.chainId);
      requireIdle(c);
      if (!c.board.nodes.length) throw new ChainOpError(`Chain "${c.name}" has no steps`);
      if (a.open) openChain(c);
      const summary = await startChainRun(c.id, qc);
      if (!summary) throw new ChainOpError(`Chain "${c.name}" could not be started`);
      return {
        summary,
        chain: describeChain(requireChain(c.id), { bodyMaxChars: Number(a.bodyMaxChars ?? 2000) }),
      };
    }

    case 'stop': {
      const c = requireChain(a.chainId);
      return { stopped: stopChainRun(c.id), id: c.id };
    }

    case 'open': {
      const c = requireChain(a.chainId);
      openChain(c);
      return { opened: true, id: c.id, name: c.name };
    }

    default:
      throw new ChainOpError(`Unknown chain operation: ${op}`);
  }
}

/** Show the chain on the board in the Volt window. */
function openChain(c: SavedChain) {
  const sel = useSelection.getState();
  if (sel.workspaceId !== c.workspaceId) sel.setWorkspaceId(c.workspaceId);
  useChain.getState().setActiveChain(c.workspaceId, c.id);
  useSelection.getState().setMainView('chain');
}
