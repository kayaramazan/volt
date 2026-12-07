// Main → renderer RPC for the MCP chain tools.
//
// Request chains live in the renderer (zustand store persisted to
// localStorage, see src/stores/chain.ts), and a chain run needs the renderer
// anyway (it resolves variables, OAuth and send settings the same way the
// Send button does). So chain tools forward an operation to the window:
//
//   main  → volt:event { kind: 'mcp:chain', callId, op, args }
//   renderer runs it against the store (src/hooks/useMcpChainBridge.ts)
//   renderer → mcp:chainResult { callId, ok, result | error }
//
// Doing it this way also means the open board updates live while an agent
// edits or runs a chain.

import { randomUUID } from 'node:crypto';

import { whenRendererReady } from '../widget/bridge';

export type ChainOp =
  | 'list'
  | 'get'
  | 'create'
  | 'update'
  | 'delete'
  | 'duplicate'
  | 'addStep'
  | 'updateStep'
  | 'removeStep'
  | 'connect'
  | 'disconnect'
  | 'run'
  | 'stop'
  | 'open';

const DEFAULT_TIMEOUT_MS = 30_000;
/** Renderer not reachable at all (window still loading, crashed). */
const READY_TIMEOUT_MS = 20_000;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}
const pending = new Map<string, Pending>();

export async function callChainOp<T = unknown>(
  op: ChainOp,
  args: Record<string, unknown>,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  let readyTimer: NodeJS.Timeout | undefined;
  const wc = await Promise.race([
    whenRendererReady(),
    new Promise<never>((_, reject) => {
      readyTimer = setTimeout(
        () => reject(new Error('The Chita window is not ready. Open Chita and try again.')),
        READY_TIMEOUT_MS,
      );
    }),
  ]).finally(() => clearTimeout(readyTimer));

  const callId = randomUUID();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(callId);
      reject(new Error(`Chain operation "${op}" timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    pending.set(callId, { resolve: resolve as (v: unknown) => void, reject, timer });
    wc.send('volt:event', { kind: 'mcp:chain', callId, op, args });
  });
}

/** Renderer reply (IPC `mcp:chainResult`). */
export function completeChainCall(callId: string, ok: boolean, result: unknown, error?: string) {
  const p = pending.get(callId);
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(callId);
  if (ok) p.resolve(result);
  else p.reject(new Error(error || 'Chain operation failed'));
}
