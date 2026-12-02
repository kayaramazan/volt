// F2-DL: one confirm for a volt://invite link. Lazy-loaded by App only while
// signed in with a pending invite. No auto-join. The code stays in main.

import { useQuery, useQueryClient } from '@tanstack/react-query';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { voltApi } from '@/lib/volt-api';
import { inviteConfirmView, invitePreviewKey } from '@/lib/auth-flow';
import { useDeepLinks } from '@/stores/deeplink';
import { useSignOut } from '@/hooks/useData';
import { toast } from '@/stores/toasts';
import { useEffect, useState } from 'react';

export default function InviteConfirm() {
  const qc = useQueryClient();
  const signOut = useSignOut();
  const [busy, setBusy] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const seq = useDeepLinks((d) => d.inviteSeq);
  const { data, isLoading } = useQuery({
    queryKey: invitePreviewKey(seq),
    queryFn: () => voltApi.authExt({ op: 'invitePreview' }),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });

  // A newer invite replaced the old one: drop errors that belonged to it.
  useEffect(() => setAcceptError(null), [seq]);

  async function dismiss() {
    await voltApi.authExt({ op: 'inviteDismiss' });
    useDeepLinks.getState().clear('invite');
  }

  async function join() {
    setBusy(true);
    setAcceptError(null);
    try {
      const r = await voltApi.authExt({ op: 'inviteAccept', gen: Number(data?.gen ?? -1) });
      if (r.ok) {
        toast.success(r.teamName ? `Joined ${String(r.teamName)}.` : 'Joined team.');
        qc.invalidateQueries({ queryKey: ['teams'] });
        qc.invalidateQueries({ queryKey: ['workspaces'] });
        useDeepLinks.getState().clear('invite');
      } else if (r.code === 'INVITE_CHANGED') {
        // A newer invite arrived: show its preview instead of joining the old one.
        useDeepLinks.getState().bumpInvite();
      } else {
        const v = inviteConfirmView(r);
        setAcceptError('message' in v ? v.message : "Couldn't join the team.");
        void useDeepLinks.getState().refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  const view = data ? inviteConfirmView(data) : null;
  const error = view && view.kind !== 'confirm' ? view : null;

  return (
    <Dialog open onOpenChange={(v) => !v && void dismiss()} title={view?.kind === 'confirm' ? view.title : 'Team invite'}>
      <div className="space-y-3">
        {isLoading && <p className="text-xs text-text-muted">Checking invite…</p>}
        {view?.kind === 'confirm' && <p className="text-xs text-text-muted">{view.body}</p>}
        {(error || acceptError) && (
          <div className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
            {acceptError ?? (error && 'message' in error ? error.message : '')}
          </div>
        )}
        <div className="flex justify-end gap-2">
          {error?.kind === 'mismatch' && (
            <Button
              variant="ghost"
              onClick={async () => {
                // Keep the invite so the sign-in screen can show it for the right account.
                await voltApi.authExt({ op: 'keepInviteOnLogout' });
                await signOut();
              }}
            >
              Sign out
            </Button>
          )}
          {error?.kind === 'unverified' && (
            <Button
              variant="ghost"
              onClick={async () => {
                const r = await voltApi.authExt({ op: 'resendVerification' });
                if (r.ok) toast.success('Verification email sent.');
              }}
            >
              Resend
            </Button>
          )}
          <Button variant="ghost" data-autofocus onClick={() => void dismiss()}>
            {view?.kind === 'confirm' ? 'Cancel' : 'Close'}
          </Button>
          {view?.kind === 'confirm' && (
            <Button variant="primary" disabled={busy} onClick={join}>
              {busy ? 'Joining…' : 'Join'}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
