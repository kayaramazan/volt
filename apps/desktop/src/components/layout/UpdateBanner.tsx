import { useState } from 'react';
import { Download, Loader2, RotateCw, X } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { useUpdateActions, useUpdateStatus } from '@/hooks/useUpdate';

/**
 * Small bottom-left card shown when a newer Chita release exists. With
 * auto-update on, the download runs in the background and the card only
 * appears once the update is ready to install.
 */
export function UpdateBanner() {
  const { data: s } = useUpdateStatus();
  const { download, install } = useUpdateActions();
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  if (!s || !s.latestVersion || dismissedFor === `${s.state}:${s.latestVersion}`) return null;
  const visible =
    s.state === 'ready' ||
    (s.state === 'available' && !(s.autoUpdate && s.canInstall)) ||
    (s.state === 'downloading' && !s.autoUpdate);
  if (!visible) return null;

  return (
    <div className="fixed bottom-3 left-3 z-40 w-72 rounded-lg border border-border bg-bg-elevated p-3 text-xs shadow-xl">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <p className="font-medium text-text">
            {s.state === 'ready' ? `Chita ${s.latestVersion} is ready` : `Chita ${s.latestVersion} is available`}
          </p>
          <p className="mt-0.5 text-text-muted">
            {s.state === 'ready'
              ? 'Restart to finish updating. It also installs when you quit.'
              : s.state === 'downloading'
                ? `Downloading… ${Math.round((s.progress ?? 0) * 100)}%`
                : `You have ${s.currentVersion}.`}
          </p>
        </div>
        <button
          type="button"
          className="rounded p-0.5 text-text-muted hover:bg-bg hover:text-text"
          onClick={() => setDismissedFor(`${s.state}:${s.latestVersion}`)}
          title="Later"
        >
          <X size={12} />
        </button>
      </div>
      <div className="mt-2 flex justify-end">
        {s.state === 'ready' ? (
          <Button size="sm" onClick={() => install.mutate()}>
            <RotateCw size={12} />
            Restart now
          </Button>
        ) : s.state === 'downloading' ? (
          <Button size="sm" disabled>
            <Loader2 size={12} className="animate-spin" />
            Downloading
          </Button>
        ) : (
          <Button size="sm" onClick={() => download.mutate()}>
            <Download size={12} />
            {s.canInstall ? 'Download & install' : 'Open release page'}
          </Button>
        )}
      </div>
    </div>
  );
}
