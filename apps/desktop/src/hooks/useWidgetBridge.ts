// Renderer half of the macOS desktop widget (electron/core/widget/bridge.ts).
//
//   widget:run  {runId, requestId} → resolve + send the SAVED request the same
//               way the Send button does (env, collection vars, globals, auth
//               incl. OAuth, send settings, scripts), then report back.
//   widget:open {requestId}        → reveal the request (switching workspace).

import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';

import { onVoltEvent, voltApi } from '@/lib/volt-api';
import { prepareSavedSend, type SavedRequestRow } from '@/lib/send-saved';
import { useSelection } from '@/stores/selection';

export function useWidgetBridge() {
  const qc = useQueryClient();
  useEffect(() => {
    const off = onVoltEvent((event: unknown) => {
      const e = event as { kind?: string; runId?: string; requestId?: string };
      if (e?.kind === 'widget:run' && e.runId && e.requestId) {
        const runId = e.runId;
        void runSavedRequest(e.requestId, qc).then(
          (r) => voltApi['widget:runResult']({ runId, ...r }),
          (err: unknown) =>
            voltApi['widget:runResult']({ runId, ok: false, error: String((err as Error)?.message ?? err).slice(0, 400) }),
        );
      } else if (e?.kind === 'widget:open' && e.requestId) {
        void revealRequest(e.requestId);
      }
    });
    // Announce after subscribing so main never sends into the void.
    void voltApi['widget:ready']({});
    return off;
  }, [qc]);
}

async function revealRequest(requestId: string) {
  const saved = (await voltApi['apiRequest:get']({ id: requestId })) as SavedRequestRow | null;
  if (!saved) return;
  const sel = useSelection.getState();
  sel.setWorkspaceId(saved.workspaceId);
  useSelection.getState().selectRequest(requestId);
}

async function runSavedRequest(
  requestId: string,
  qc: QueryClient,
): Promise<{ ok: boolean; error?: string }> {
  const prepared = await prepareSavedSend(requestId, 'widget-send');
  if (!prepared.ok) return { ok: false, error: prepared.error };
  const workspaceId = prepared.saved.workspaceId;

  try {
    // request:send records history and the widget result in main.
    await voltApi['request:send'](prepared.input);
    return { ok: true };
  } finally {
    // Scripts may have changed env/globals; history has a new row.
    qc.invalidateQueries({ queryKey: ['environments', workspaceId] });
    qc.invalidateQueries({ queryKey: ['globals'] });
    qc.invalidateQueries({ queryKey: ['history'] });
  }
}
