import { useMemo, useState } from 'react';
import { ChevronRight, Folder } from 'lucide-react';

import { collectInheritedHeaders, type InheritScope } from '@volt/shared';
import { cn } from '@/lib/util';

interface Props {
  /** Folder chain of the request/folder, direct parent first. */
  chain: InheritScope[];
  /** The item's own header rows — same-named enabled rows override. */
  ownHeaders?: Array<{ key: string; enabled?: boolean }>;
  /** Noun for the help text ("request" / "folder"). */
  subject?: string;
}

/**
 * Read-only list of headers defined on parent folders. They are sent with the
 * request unless a row of the same name (case-insensitive) is defined below.
 * Edit them from the folder's "Auth & headers…" menu.
 */
export function InheritedHeaders({ chain, ownHeaders = [], subject = 'request' }: Props) {
  const [open, setOpen] = useState(true);
  const inherited = useMemo(() => collectInheritedHeaders(chain), [chain]);
  const overridden = useMemo(
    () =>
      new Set(
        ownHeaders
          .filter((h) => h.enabled !== false && h.key)
          .map((h) => h.key.toLowerCase()),
      ),
    [ownHeaders],
  );

  if (inherited.length === 0) return null;
  const activeCount = inherited.filter((h) => !overridden.has(h.key.toLowerCase())).length;

  return (
    <div className="border-b border-border/60 bg-bg-elevated/30">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] text-text-muted hover:bg-bg-elevated/50"
      >
        <ChevronRight size={11} className={cn('transition-transform', open && 'rotate-90')} />
        <span className="text-text">Inherited headers</span>
        <span className="text-text-muted">
          ({activeCount} from parent folders; a {subject} header with the same name overrides)
        </span>
      </button>
      {open && (
        <div className="flex flex-col">
          {inherited.map((h) => {
            const isOverridden = overridden.has(h.key.toLowerCase());
            return (
              <div
                key={h.key.toLowerCase()}
                className={cn(
                  'flex items-center gap-2 border-t border-border/40 px-2 py-1 text-xs',
                  isOverridden && 'opacity-50',
                )}
                title={isOverridden ? `Overridden by this ${subject}'s own header` : undefined}
              >
                <span
                  className={cn('w-1/3 truncate font-mono text-text', isOverridden && 'line-through')}
                >
                  {h.key}
                </span>
                <span
                  className={cn('flex-1 truncate font-mono text-text-muted', isOverridden && 'line-through')}
                >
                  {h.value}
                </span>
                <span className="flex max-w-[30%] items-center gap-1 truncate text-[10px] text-text-muted">
                  <Folder size={10} className="shrink-0" />
                  <span className="truncate">{h.source.name ?? 'folder'}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
