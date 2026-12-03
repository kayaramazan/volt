'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { errorMessage, type ErrorContext } from '@/lib/account/view';
import { ErrorText } from './ui';

/** Plain modal panel (team management): same focus rules as ConfirmDialog. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dlg = ref.current;
    const opener = document.activeElement;
    if (dlg && !dlg.open) dlg.showModal();
    closeRef.current?.focus();
    return () => {
      if (dlg?.open) dlg.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto max-h-[90vh] w-[calc(100%-32px)] max-w-[640px] overflow-y-auto rounded-2xl border border-border bg-bg-elevated p-0 text-text backdrop:bg-black/70 max-sm:max-h-full max-sm:w-full max-sm:max-w-none"
    >
      <div className="flex flex-col gap-5 p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-[19px] font-semibold">
            {title}
          </h2>
          <button ref={closeRef} type="button" className="btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/**
 * One-step confirmation (F8-ui B3): native modal <dialog> (focus stays
 * inside, Escape closes), initial focus on Cancel, focus returns to the
 * opener, errors are shown inside and keep the dialog open.
 */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  errorContext = 'other',
  onConfirm,
  onClose,
  children,
  confirmDisabled = false,
}: {
  title: string;
  body: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  errorContext?: ErrorContext;
  /** Resolves to close the dialog; a throw shows the error and keeps it open. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  children?: ReactNode;
  confirmDisabled?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dlg = ref.current;
    opener.current = document.activeElement;
    if (dlg && !dlg.open) dlg.showModal();
    cancelRef.current?.focus();
    return () => {
      if (dlg?.open) dlg.close();
      const el = opener.current;
      if (el instanceof HTMLElement && el.isConnected) el.focus();
    };
  }, []);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setError(errorMessage(e, errorContext));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[calc(100%-32px)] max-w-[480px] rounded-2xl border border-border bg-bg-elevated p-0 text-text backdrop:bg-black/70 max-sm:w-full max-sm:max-w-none"
    >
      <form
        method="dialog"
        className="flex flex-col gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !confirmDisabled) void confirm();
        }}
      >
        <h2 id={titleId} className="text-[19px] font-semibold">
          {title}
        </h2>
        <div id={bodyId} className="text-text-soft">
          {body}
        </div>
        {children}
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex flex-wrap justify-end gap-3 pt-2">
          <button ref={cancelRef} type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="submit" className={destructive ? 'btn-danger' : 'btn-account'} disabled={busy || confirmDisabled}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
