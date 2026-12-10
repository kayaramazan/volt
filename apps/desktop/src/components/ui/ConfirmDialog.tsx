// The one confirm dialog of the app (see stores/confirm.ts). Mounted once.

import { useRef } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useConfirm, type ConfirmOptions } from '@/stores/confirm';

export function ConfirmHost() {
  const pending = useConfirm((s) => s.pending);
  const answer = useConfirm((s) => s.answer);
  // Keep the last question while the dialog animates out.
  const last = useRef<ConfirmOptions | null>(null);
  if (pending) last.current = pending.options;
  const o = pending?.options ?? last.current;
  if (!o) return null;
  const danger = o.tone === 'danger';

  return (
    <Dialog
      open={!!pending}
      onOpenChange={(v) => !v && answer(false)}
      title={o.title}
      icon={danger ? <AlertTriangle size={17} className="text-error" /> : <HelpCircle size={17} />}
      className="max-w-md"
      footer={
        <>
          <span />
          <div className="flex gap-2">
            <Button variant="ghost" type="button" onClick={() => answer(false)}>
              {o.cancelLabel ?? 'Cancel'}
            </Button>
            <Button variant={danger ? 'danger' : 'primary'} type="button" onClick={() => answer(true)} data-autofocus>
              {o.confirmLabel}
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-2 text-13 leading-relaxed text-text-muted">
        {(o.message ?? '').split(/\n{2,}/).filter(Boolean).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
    </Dialog>
  );
}
