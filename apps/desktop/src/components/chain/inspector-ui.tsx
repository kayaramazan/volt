import { useState } from 'react';
import { ChevronRight } from 'lucide-react';

import { cn } from '@/lib/util';

// Small layout pieces shared by the node inspector's sections.

export function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-border px-4 py-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Collapsible({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-text-muted hover:text-text"
      >
        <ChevronRight size={11} className={cn('transition-transform', open && 'rotate-90')} />
        {title}
      </button>
      {open && <div className="mt-1">{children}</div>}
    </div>
  );
}

/** Compact pill tabs, as used in a section header. */
export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ value: T; label: React.ReactNode }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex gap-0.5 rounded-md bg-bg-elevated p-0.5 text-[11px]">
      {tabs.map((t) => (
        <button
          key={t.value}
          type="button"
          onClick={() => onChange(t.value)}
          className={cn(
            'whitespace-nowrap rounded px-2 py-0.5',
            value === t.value ? 'bg-bg text-text shadow-sm' : 'text-text-muted hover:text-text',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
