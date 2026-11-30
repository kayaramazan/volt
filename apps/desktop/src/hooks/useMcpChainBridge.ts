// Renderer side of the MCP chain tools: main forwards
//   volt:event { kind: 'mcp:chain', callId, op, args }
// and gets the answer back on `mcp:chainResult` (electron/core/mcp/chain-bridge.ts).
// The window announces itself via `widget:ready` (useWidgetBridge).

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { onVoltEvent, voltApi } from '@/lib/volt-api';
import { runChainOp } from '@/lib/chain/mcp-ops';

export function useMcpChainBridge() {
  const qc = useQueryClient();
  useEffect(
    () =>
      onVoltEvent((event: unknown) => {
        const e = event as { kind?: string; callId?: string; op?: string; args?: Record<string, unknown> };
        if (e?.kind !== 'mcp:chain' || !e.callId || !e.op) return;
        const callId = e.callId;
        runChainOp(e.op, e.args ?? {}, qc).then(
          // Round-trip through JSON so nothing un-clonable reaches IPC.
          (result) => voltApi['mcp:chainResult']({ callId, ok: true, result: JSON.parse(JSON.stringify(result ?? null)) }),
          (err: unknown) =>
            voltApi['mcp:chainResult']({
              callId,
              ok: false,
              error: String((err as Error)?.message ?? err).slice(0, 2000),
            }),
        );
      }),
    [qc],
  );
}
