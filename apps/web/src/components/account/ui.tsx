'use client';

import Link from 'next/link';
import { forwardRef, type ReactNode } from 'react';
import type { BadgeTone } from '@/lib/account/view';
import { meterPercent } from '@/lib/account/view';

const TONE: Record<BadgeTone, string> = {
  success: 'border-success-border bg-success-bg text-success',
  accent: 'border-accent-border bg-accent-bg text-accent',
  warning: 'border-warning-border bg-warning-bg text-warning',
  error: 'border-error-border bg-error-bg text-error-soft',
  muted: 'border-border bg-bg text-text-muted',
};

export function Badge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-xs ${TONE[tone]}`}>{children}</span>
  );
}

/** Progress bar with a text label for screen readers (role=img as in the mock-ups). */
export function Meter({ used, max, label, warn = false, thick = false }: {
  used: number;
  max: number | null;
  label: string;
  warn?: boolean;
  thick?: boolean;
}) {
  return (
    <div role="img" aria-label={label} className={`${thick ? 'h-2' : 'h-1.5'} overflow-hidden rounded-full bg-border`}>
      <div className={`h-full ${warn ? 'bg-warning' : 'bg-accent'}`} style={{ width: `${meterPercent(used, max)}%` }} />
    </div>
  );
}

export const PageHeader = forwardRef<HTMLHeadingElement, { title: string; subtitle?: ReactNode; actions?: ReactNode }>(
  function PageHeader({ title, subtitle, actions }, ref) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 ref={ref} tabIndex={-1} className="text-[28px] font-bold tracking-tight outline-none">
            {title}
          </h1>
          {subtitle && <div className="text-text-muted">{subtitle}</div>}
        </div>
        {actions}
      </div>
    );
  },
);

export function Card({ children, className = '', as: Tag = 'section', ...rest }: {
  children: ReactNode;
  className?: string;
  as?: 'section' | 'div';
  'aria-labelledby'?: string;
}) {
  return (
    <Tag className={`flex flex-col gap-3.5 rounded-xl border border-border bg-bg-elevated p-6 ${className}`} {...rest}>
      {children}
    </Tag>
  );
}

export function Loading() {
  return <p className="text-text-muted">Loading…</p>;
}

/** Load failure: one manual retry, no automatic refetch. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-4 rounded-xl border border-error-border bg-error-bg p-5">
      <span className="flex-1">{message === 'You appear to be offline.' ? message : "Couldn't load this page."}</span>
      <button type="button" className="btn-ghost" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export function ErrorText({ id, children }: { id?: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="text-[14px] text-error-soft">
      {children}
    </p>
  );
}

export function InfoBox({ tone = 'muted', children }: { tone?: 'muted' | 'warning' | 'success' | 'error'; children: ReactNode }) {
  const cls = {
    muted: 'border-border bg-bg-elevated',
    warning: 'border-warning-border bg-warning-bg',
    success: 'border-success-border bg-success-bg',
    error: 'border-error-border bg-error-bg',
  }[tone];
  return <div className={`rounded-xl border p-5 ${cls}`}>{children}</div>;
}

export function Denied() {
  return (
    <div className="flex flex-col items-start gap-4">
      <h1 tabIndex={-1} className="text-[28px] font-bold tracking-tight outline-none">
        You don&apos;t have access to this page.
      </h1>
      <Link href="/account/" className="btn-primary">
        Go to Overview
      </Link>
    </div>
  );
}

export function Field({ id, label, children, hint, error }: {
  id: string;
  label: string;
  children: ReactNode;
  hint?: ReactNode;
  error?: string | null;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[14px] font-medium">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-[13px] text-text-muted">
          {hint}
        </p>
      )}
      {error && <ErrorText id={`${id}-error`}>{error}</ErrorText>}
    </div>
  );
}
