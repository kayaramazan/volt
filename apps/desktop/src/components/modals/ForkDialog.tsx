// F6b "Fork…" dialog (docs/decisions/F6-ui.md section 3, F6.md "F6-03").
// Lazy chunk, mounted only while open. No request until Fork is clicked; the
// target list comes from the workspace list already in memory. The fork copy
// is made by the server; secrets are never copied. No timer, no listener.

import { useEffect, useRef, useState } from 'react';
import { Lock, WifiOff } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import { EntryView } from '@/components/plan/PlanUi';
import { useWorkspaces } from '@/hooks/useData';
import { useIsOffline } from '@/hooks/useCollab';
import { useShareUpsell } from '@/hooks/useShare';
import { FORK_COPY, forkErrorText, forkTargets, type TargetWorkspace } from '@/lib/fork';
import type { ForkResult } from '@/lib/fork-types';
import { useModals } from '@/stores/modals';
import { selectShare, useShare } from '@/stores/share';
import { toast } from '@/stores/toasts';

export default function ForkDialog() {
  const { current, close } = useModals();
  if (current.kind !== 'fork-collection') return null;
  return <ForkBody workspaceId={current.workspaceId} collectionId={current.collectionId} name={current.name} onClose={close} />;
}

function ForkBody({
  workspaceId,
  collectionId,
  name,
  onClose,
}: {
  workspaceId: string;
  collectionId: string;
  name: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const offline = useIsOffline();
  const { data: workspaces } = useWorkspaces();
  const flags = useShare(selectShare(workspaceId));
  const upsell = useShareUpsell(workspaceId, FORK_COPY.adminNote);
  const targets = forkTargets(((workspaces as { team?: TargetWorkspace[] } | undefined)?.team ?? []) as TargetWorkspace[], workspaceId);
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One id for this dialog: a retry after a timeout cannot make a second fork.
  const forkId = useRef(globalThis.crypto.randomUUID());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const targetId = picked || (targets.length === 1 ? targets[0]!.id : '');
  // `share` absent = old backend (menu hidden); present without `forks` = not Business.
  const gated = flags ? !flags.forks : false;

  async function run() {
    const target = targets.find((t) => t.id === targetId);
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    let res: ForkResult<unknown>;
    try {
      res = (await window.volt.fork({ op: 'create', sourceWorkspaceId: workspaceId, collectionId, targetWorkspaceId: target.id, forkId: forkId.current })) as ForkResult<unknown>;
    } catch {
      res = { ok: false, code: 'ERROR' };
    }
    if (!alive.current) return;
    setBusy(false);
    if (res.ok) {
      void qc.invalidateQueries({ queryKey: ['collections', target.id] });
      void qc.invalidateQueries({ queryKey: ['requests', target.id] });
      toast.success(FORK_COPY.forked(target.name));
      onClose();
      return;
    }
    setError(forkErrorText(res.code));
  }

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()} title={`${FORK_COPY.forkTitle}: ${name}`} description={FORK_COPY.forkIntro} className="max-w-md max-sm:max-w-full">
      <div className="flex flex-col gap-3 text-xs">
        {gated ? (
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-1.5 text-text">
              <Lock size={12} className="shrink-0" aria-hidden />
              <span>{FORK_COPY.businessOnly}</span>
            </p>
            <EntryView entry={upsell} />
          </div>
        ) : (
          <>
            <p className="text-text-muted">{FORK_COPY.forkIntro}</p>
            <div>
              <p className="mb-1 text-text-muted">{FORK_COPY.target}</p>
              <Select
                value={targetId}
                options={targets.map((t) => ({ value: t.id, label: t.name }))}
                placeholder={FORK_COPY.targetPlaceholder}
                disabled={targets.length === 0 || busy}
                onChange={(e) => setPicked(e.target.value)}
                aria-label={FORK_COPY.target}
                className="w-full"
              />
              {targets.length === 0 && <p className="mt-1 text-text-muted">{FORK_COPY.noTargets}</p>}
            </div>
            <p className="text-text-muted">{FORK_COPY.notCopied}</p>
            {offline && (
              <p role="status" className="flex items-center gap-1.5 text-text-muted">
                <WifiOff size={12} className="shrink-0" aria-hidden />
                You&apos;re offline. Reconnect to fork.
              </p>
            )}
            {error && (
              <p role="alert" className="text-error">
                {error}
              </p>
            )}
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {gated ? FORK_COPY.close : FORK_COPY.cancel}
          </Button>
          {!gated && (
            <Button variant="primary" disabled={!targetId || busy || offline} onClick={() => void run()}>
              {busy ? FORK_COPY.forking : FORK_COPY.fork}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
