// F2-05: thin strip under the TopBar for unverified accounts. Rendered only
// when signed in, the server can send mail and the account is unverified.

import { useState } from 'react';
import { X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import { Button } from '@/components/ui/Button';
import { voltApi } from '@/lib/volt-api';
import { toast } from '@/stores/toasts';
import { showVerifyBanner } from '@/lib/auth-flow';

export function VerifyBanner({ loggedIn, email }: { loggedIn: boolean; email: string | null | undefined }) {
  const [dismissed, setDismissed] = useState(false);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  // One request per sign-in; re-read only after the verify deep link.
  const { data } = useQuery({
    queryKey: ['account-info', email],
    queryFn: async () => {
      const r = await voltApi.authExt({ op: 'accountInfo' });
      return { emailVerified: (r.emailVerified as boolean | null) ?? null, mailConfigured: r.mailConfigured === true };
    },
    enabled: loggedIn,
    staleTime: Infinity,
  });
  if (!showVerifyBanner(data, loggedIn, dismissed)) return null;

  async function resend() {
    setBusy(true);
    try {
      const r = await voltApi.authExt({ op: 'resendVerification' });
      if (r.ok) {
        setSent(true);
        toast.success('Verification email sent.');
      } else {
        toast.error('Could not send the email', r.code === 'RATE_LIMITED' ? 'Please wait a moment before trying again.' : r.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-3 border-b border-border bg-bg-elevated px-3 py-1.5 text-xs text-text-muted">
      <span className="flex-1">Verify your email address to join teams and send invites.</span>
      <Button size="sm" variant="ghost" disabled={busy || sent} onClick={resend}>
        {sent ? 'Sent' : 'Resend email'}
      </Button>
      <button type="button" aria-label="Dismiss" onClick={() => setDismissed(true)} className="rounded p-1 hover:bg-bg hover:text-text">
        <X size={12} />
      </button>
    </div>
  );
}
