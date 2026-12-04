import { useEffect, useRef, useState } from 'react';
import { Pencil, Workflow } from 'lucide-react';

import { useChain } from '@/stores/chain';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { cn } from '@/lib/util';

/**
 * Toolbar title for the chain board: the chain's name; double-click it or use
 * the pencil to rename. Which chain is open is the tab strip's business.
 */
export function ChainTitle({ workspaceId, chainId }: { workspaceId: string; chainId: string }) {
  // While a board is still loading the summary names it.
  const name = useChain((s) => s.chains[chainId]?.name ?? s.lists[workspaceId]?.find((c) => c.id === chainId)?.name);
  // F1-02: viewers cannot rename.
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const [renaming, setRenaming] = useState(false);
  if (name === undefined) return null;

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Workflow size={15} className="flex-shrink-0 text-accent" aria-hidden />
      {renaming && !readOnly ? (
        <RenameInput
          initial={name}
          className="w-52 text-13 font-semibold"
          onDone={(next) => {
            if (next != null) useChain.getState().renameChain(chainId, next);
            setRenaming(false);
          }}
        />
      ) : (
        <>
          <span
            onDoubleClick={() => !readOnly && setRenaming(true)}
            className="max-w-[280px] truncate px-1.5 text-13 font-semibold text-text"
            title={readOnly ? name : `${name} (double-click to rename)`}
          >
            {name}
          </span>
          {!readOnly && (
            <button
              type="button"
              onClick={() => setRenaming(true)}
              className="rounded p-1 text-text-muted opacity-60 hover:bg-bg-elevated hover:text-text hover:opacity-100"
              title="Rename chain"
              aria-label="Rename chain"
            >
              <Pencil size={12} />
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Text field that commits on Enter / blur and cancels on Escape. */
export function RenameInput({
  initial,
  className,
  label = 'Chain name',
  maxLength = 80,
  placeholder,
  onDone,
}: {
  initial: string;
  className?: string;
  label?: string;
  maxLength?: number;
  placeholder?: string;
  onDone: (name: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      ref={ref}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(value);
        if (e.key === 'Escape') finish(null);
      }}
      maxLength={maxLength}
      aria-label={label}
      placeholder={placeholder}
      className={cn(
        'h-7 min-w-0 rounded-md border border-accent bg-bg px-2 text-text outline-none ring-1 ring-accent',
        className,
      )}
    />
  );
}
