import type { ReactNode } from 'react';
import { methodColor, methodLabel, type Method } from '@/content/demos';

/** App window chrome shared by the demos. */
export function WindowFrame({ title, children, className = '' }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div
      className={`overflow-hidden rounded-[14px] border border-border bg-bg-elevated text-left shadow-[0_40px_120px_rgba(0,0,0,0.6)] ${className}`}
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <span className="h-3 w-3 rounded-full bg-neutral-700" />
        <span className="h-3 w-3 rounded-full bg-neutral-700" />
        <span className="h-3 w-3 rounded-full bg-neutral-700" />
        <span className="flex-grow truncate text-center text-[13px] text-text-muted">{title}</span>
        <span className="w-[52px]" />
      </div>
      {children}
    </div>
  );
}

export function MethodTag({ method, className = '' }: { method: Method; className?: string }) {
  return <span className={`font-mono font-medium ${methodColor[method]} ${className}`}>{methodLabel[method]}</span>;
}

/** A URL with its {{variables}} in the accent colour. `flash` highlights one of them. */
export function VarText({ text, flash }: { text: string; flash?: string }) {
  const parts = text.split(/(\{\{[^}]+\}\})/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) => {
        const name = /^\{\{([^}]+)\}\}$/.exec(p)?.[1];
        if (!name) return <span key={i}>{p}</span>;
        return (
          <span
            key={i}
            className={`rounded-sm text-accent transition-colors duration-500 ${flash === name ? 'bg-accent/25' : 'bg-transparent'}`}
          >
            {p}
          </span>
        );
      })}
    </>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`animate-spin ${className}`} fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function CheckCircle({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}

/** Pause / play control for a looping demo. Rendered below the frame, outside the role="img" element. */
export function PauseButton({ paused, onClick, label }: { paused: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${paused ? 'Play' : 'Pause'} ${label}`}
      className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-border bg-bg/80 text-text-muted backdrop-blur transition-colors hover:border-neutral-600 hover:text-text"
    >
      {paused ? (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <path d="M7 4.5v15l13-7.5z" />
        </svg>
      ) : (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
          <rect x="5" y="4" width="5" height="16" rx="1" />
          <rect x="14" y="4" width="5" height="16" rx="1" />
        </svg>
      )}
    </button>
  );
}
