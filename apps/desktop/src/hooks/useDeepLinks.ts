// F2-DL renderer side: reacts to one-off deeplink:* events from main. No
// polling; the listener is a single subscription for the app's lifetime.

import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { onVoltEvent } from '@/lib/volt-api';
import { toast } from '@/stores/toasts';
import { useDeepLinks } from '@/stores/deeplink';

export function useDeepLinkEvents() {
  const qc = useQueryClient();
  useEffect(() => {
    // A link delivered before this mounted is still in main's slot.
    void useDeepLinks.getState().refresh();
    const off = onVoltEvent((event: unknown) => {
      const e = event as { kind?: string; ok?: boolean };
      switch (e?.kind) {
        case 'deeplink:invite':
          useDeepLinks.getState().bumpInvite();
          void useDeepLinks.getState().refresh();
          break;
        case 'deeplink:reset':
          void useDeepLinks.getState().refresh();
          break;
        case 'deeplink:verify':
          if (e.ok) {
            toast.success('Email verified.');
            qc.invalidateQueries({ queryKey: ['account-info'] });
          } else {
            toast.error('This verification link is invalid or has expired.');
          }
          break;
        case 'deeplink:invalid':
          toast.error("This invite link isn't valid.");
          break;
      }
    });
    return off;
  }, [qc]);
}
