// Start / stop a saved chain's run. Shared by the board's Run button and the
// MCP `run_chain` tool so both drive the same store state (the board shows an
// MCP-started run live, and Stop works for either).

import type { QueryClient } from '@tanstack/react-query';

import { voltApi } from '@/lib/volt-api';
import { useChain } from '@/stores/chain';

import { cancelRun, createRunHandle, runChain, type RunHandle } from './runner';
import type { RunSummary } from './types';

/** Active run per chain (module level so Stop works after re-opening the board). */
const activeRuns = new Map<string, RunHandle>();

/**
 * Runs the chain and resolves with the summary, or `null` when it did not
 * start (unknown chain, no steps, or already running).
 */
export async function startChainRun(chainId: string, qc: QueryClient): Promise<RunSummary | null> {
  const store = useChain.getState();
  const chain = store.chains[chainId];
  if (!chain?.board.nodes.length || store.running[chainId]) return null;

  const { workspaceId, board } = chain;
  store.clearRuns(chainId);
  store.setRunning(chainId, true);
  const handle = createRunHandle();
  activeRuns.set(chainId, handle);
  try {
    // Names only feed "upstream X failed" messages; a lookup failure is fine.
    const rows = (await voltApi['apiRequest:list']({ workspaceId }).catch(() => [])) as Array<{
      id: string;
      name: string;
    }>;
    const names = new Map(rows.map((r) => [r.id, r.name]));
    const summary = await runChain(board, names, handle, (id, r) =>
      useChain.getState().setNodeRun(chainId, id, r),
    );
    useChain.getState().setSummary(chainId, summary);
    return summary;
  } finally {
    activeRuns.delete(chainId);
    useChain.getState().setRunning(chainId, false);
    // Scripts / extract rules may have written env vars + globals, and every
    // send recorded a history row.
    qc.invalidateQueries({ queryKey: ['environments', workspaceId] });
    qc.invalidateQueries({ queryKey: ['globals'] });
    qc.invalidateQueries({ queryKey: ['history', workspaceId] });
  }
}

/** Stop a running chain. Returns false when it wasn't running. */
export function stopChainRun(chainId: string): boolean {
  const h = activeRuns.get(chainId);
  if (!h) return false;
  void cancelRun(h);
  return true;
}
