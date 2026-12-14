// "Sync this workspace" (top bar and Settings → Workspace): confirm, upload,
// and say what happened. A workspace made while signed out stays on this
// computer until the user chooses this; signing in alone never uploads it.

import { useSyncWorkspace } from '@/hooks/useData';
import { limitErrorText, parseVoltError } from '@/lib/plan';
import { confirmDialog } from '@/stores/confirm';
import { toast } from '@/stores/toasts';

export function syncWorkspaceConfirmText(name: string): { title: string; message: string } {
  return {
    title: `Sync “${name}” to your account?`,
    message:
      'Its collections, requests, environments, globals and chains are uploaded and appear on every device you sign in to. ' +
      'Request history and secret values stay on this computer. It then counts toward your plan’s synced workspaces.',
  };
}

export function useSyncWorkspaceAction() {
  const sync = useSyncWorkspace();
  async function run(ws: { id: string; name: string }): Promise<boolean> {
    const ok = await confirmDialog({ ...syncWorkspaceConfirmText(ws.name), confirmLabel: 'Sync workspace' });
    if (!ok) return false;
    try {
      await sync.mutateAsync(ws.id);
      toast.success('Workspace synced', `“${ws.name}” now syncs to your account. Its contents upload in the background.`);
      return true;
    } catch (err) {
      const e = parseVoltError(err);
      if (e.code === 'PLAN_LIMIT_EXCEEDED') {
        toast.error('Could not sync workspace', limitErrorText(e.details, e.message, 'personal'));
      }
      return false;
    }
  }
  return { run, isPending: sync.isPending };
}
