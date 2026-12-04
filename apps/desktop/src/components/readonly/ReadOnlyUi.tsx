// F1-02 viewer read-only UI (docs/decisions/F1-ui.md). Loaded lazily: only
// viewers of a team workspace ever download/parse this module.

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock, X } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { FOLDER_READ_ONLY_HINT, HINT_TEXT, VIEWER_TOOLTIP } from '@/lib/readonly';
import { PLAN_READ_ONLY_HINT, planPendingLabel } from '@/lib/plan';
import { useReadOnlyHint } from '@/stores/readonly';
import { toast } from '@/stores/toasts';
import { voltApi } from '@/lib/volt-api';

/** "Viewer" badge next to the workspace name in the TopBar. */
export function ViewerBadge() {
  return (
    <span
      className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border px-1.5 py-0.5 text-[11px] text-text-muted"
      title={VIEWER_TOOLTIP}
      aria-label={VIEWER_TOOLTIP}
      role="note"
    >
      <Lock size={12} aria-hidden />
      Viewer
    </span>
  );
}

/**
 * The one dismissible hint strip at the top of the request editor. F8-04: in
 * a plan read-only workspace the plan strip explains the state, so this shows
 * only after a blocked write, with the plan text.
 */
export function ReadOnlyHint({ plan = false, folder = false }: { plan?: boolean; folder?: boolean }) {
  const dismissed = useReadOnlyHint((s) => s.dismissed);
  const kind = useReadOnlyHint((s) => s.kind);
  const dismiss = useReadOnlyHint((s) => s.dismiss);
  if (dismissed || (plan && kind === 'default')) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-border bg-bg-elevated px-3 py-1.5 text-xs text-text-muted"
    >
      <Lock size={12} className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{folder ? FOLDER_READ_ONLY_HINT : plan ? PLAN_READ_ONLY_HINT : HINT_TEXT[kind]}</span>
      <button
        type="button"
        onClick={dismiss}
        className="rounded p-1 text-text-muted hover:bg-bg hover:text-text"
        aria-label="Dismiss"
        title="Dismiss"
      >
        <X size={12} />
      </button>
    </div>
  );
}

/**
 * Sync-indicator action for unpushed changes left in viewer workspaces:
 * "N local changes can't sync (view only)" + Discard local changes. F8-04:
 * `plan` uses the plan-limit label for plan read-only workspaces.
 */
export function ViewOnlyPending({
  count,
  workspaceIds,
  plan = false,
}: {
  count: number;
  workspaceIds: string[];
  plan?: boolean;
}) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const label = plan ? planPendingLabel(count) : `${count} local change${count === 1 ? '' : 's'} can't sync (view only)`;
  const [confirming, setConfirming] = useState(false);
  const discard = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      for (const id of workspaceIds) await voltApi.discardLocalChanges(id);
    } catch (err) {
      toast.error('Could not discard local changes', err);
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['sync-status'] });
    }
  };
  return (
    <>
    <button
      type="button"
      onClick={() => setConfirming(true)}
      disabled={busy}
      className="flex items-center gap-1.5 rounded px-1.5 py-1 text-xs text-warning hover:bg-bg disabled:opacity-40"
      title={`${label}. Click to discard local changes.`}
    >
      <Lock size={12} aria-hidden />
      <span>{busy ? 'Discarding…' : 'Discard local changes'}</span>
      <span className="rounded bg-warning/20 px-1">{count}</span>
    </button>
    <Dialog
      open={confirming}
      onOpenChange={setConfirming}
      title="Discard local changes?"
      description={`${label}. Discard local changes and reload the team's version?`}
      className="max-w-sm"
    >
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setConfirming(false)}>
          Cancel
        </Button>
        <Button variant="danger" autoFocus onClick={() => void discard()}>
          Discard
        </Button>
      </div>
    </Dialog>
    </>
  );
}
