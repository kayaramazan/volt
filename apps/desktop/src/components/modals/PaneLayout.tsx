// Shared chrome for the two-pane Teams and Settings windows: a fixed-size
// shell with a left nav that stays put and a right pane that scrolls, one
// heading style, and the red-outline Danger zone box.

import type { ReactNode } from 'react';

import { TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { cn } from '@/lib/util';

/** Dialog className for both windows: fixed comfortable size. */
export const PANE_DIALOG_CLASS = 'h-[min(640px,85vh)] max-w-[880px]';

/** Fills the Dialog body edge to edge (cancels its padding); only the right pane scrolls. */
export function PaneShell({ nav, children }: { nav: ReactNode; children: ReactNode }) {
  return (
    <div className="-m-5 flex h-[calc(100%+2.5rem)] min-h-0">
      <nav className="flex w-52 flex-shrink-0 flex-col overflow-y-auto border-r border-border bg-bg p-2">{nav}</nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-5">{children}</div>
    </div>
  );
}

/** Vertical tab list; arrow keys move between entries (Radix roving focus). */
export function NavList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TabsList aria-label={label} className="h-auto w-full flex-col items-stretch gap-0.5 overflow-visible border-b-0 p-0">
      {children}
    </TabsList>
  );
}

export function NavItem({ value, children }: { value: string; children: ReactNode }) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        'h-auto w-full flex-col items-start rounded-md px-2.5 py-1.5 text-left text-13',
        'hover:bg-bg-elevated focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
        'data-[state=active]:bg-bg-elevated data-[state=active]:after:hidden',
      )}
    >
      {children}
    </TabsTrigger>
  );
}

/** Small separator label inside the nav. */
export function NavGroupLabel({ children }: { children: ReactNode }) {
  return <div className="mt-3 border-t border-border px-2.5 pb-1 pt-2 text-xs text-text-muted">{children}</div>;
}

/** The one heading style for both windows (sentence case). */
export function PaneHeading({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn('mb-2 text-13 font-semibold text-text', className)}>{children}</h3>;
}

export function DangerZone({ children }: { children: ReactNode }) {
  return (
    <section className="mt-6 rounded-md border border-error/50 p-3" aria-label="Danger zone">
      <h3 className="mb-2 text-13 font-semibold text-error">Danger zone</h3>
      <div className="divide-y divide-error/20">{children}</div>
    </section>
  );
}

export function DangerRow({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <div className="text-13 text-text">{title}</div>
        <p className="text-[11px] text-text-muted">{description}</p>
      </div>
      {action}
    </div>
  );
}
