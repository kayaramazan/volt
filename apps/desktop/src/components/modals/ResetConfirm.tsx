// A volt://reset link arrived while signed in: the reset form lives on the
// sign-in screen, so confirm, then sign out keeping the reset slot in main.

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { voltApi } from '@/lib/volt-api';
import { useDeepLinks } from '@/stores/deeplink';
import { useSignOut } from '@/hooks/useData';

export default function ResetConfirm() {
  const signOut = useSignOut();

  async function cancel() {
    await voltApi.authExt({ op: 'resetDismiss' });
    useDeepLinks.getState().clear('reset');
  }

  return (
    <Dialog open onOpenChange={(v) => !v && void cancel()} title="Sign out and reset password?">
      <div className="space-y-3">
        <p className="text-xs text-text-muted">
          You opened a password reset link. You will be signed out, then you can choose a new password.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" data-autofocus onClick={() => void cancel()}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={async () => {
              await voltApi.authExt({ op: 'keepResetOnLogout' });
              await signOut();
            }}
          >
            Sign out and reset
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
