import { useEffect, useMemo, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Workflow,
} from 'lucide-react';

import { CHAIN_BOARDS_MAX_PER_WORKSPACE, type ChainSummary } from '@volt/shared';

import { ChainLimitError, chainsOf, reportChainError, useChain } from '@/stores/chain';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { showReadOnlyHint } from '@/stores/readonly';
import { toast } from '@/stores/toasts';
import { cn } from '@/lib/util';
import { usePlanLimit } from '@/hooks/usePlanLimit';
import { nearLimitText } from '@/lib/plan';

interface Props {
  workspaceId: string;
  chainId: string;
}

// The board remounts when the active chain changes, so a "rename the chain I
// just created" request has to survive that remount.
let pendingRename: string | null = null;
// F8-07: the near-limit chain toast shows once per workspace per session.
const nearToastShown = new Set<string>();

/**
 * Toolbar title for the chain board: shows the active chain's name (click the
 * pencil or double-click to rename) and opens a list of the workspace's saved
 * chains to switch, create, duplicate or delete.
 */
/** Above this many chains the list shows PAGE_SIZE rows plus "Show more". */
const PAGE_THRESHOLD = 100;
const PAGE_SIZE = 50;

export function ChainSwitcher({ workspaceId, chainId }: Props) {
  const chain = useChain((s) => s.chains[chainId]);
  const lists = useChain((s) => s.lists);
  const running = useChain((s) => s.running);
  const { setActiveChain, renameChain } = useChain.getState();
  // F1-02: viewers switch, search and run; they cannot create, rename,
  // duplicate or delete.
  const readOnly = useWorkspaceReadOnly(workspaceId);

  const chains = useMemo(() => chainsOf(lists, workspaceId), [lists, workspaceId]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE_SIZE);
  const chainsMax = usePlanLimit(workspaceId, 'chainBoardsPerWorkspace');

  const createChain = () => {
    useChain
      .getState()
      .createChain(workspaceId)
      .then((id) => {
        pendingRename = id;
        const near = nearToastShown.has(workspaceId) ? null : nearLimitText('chains', chains.length + 1, chainsMax);
        if (near) {
          nearToastShown.add(workspaceId);
          toast.info(near);
        }
      })
      .catch((e: unknown) => reportChainError(e, 'Could not create the chain'));
  };
  const duplicateChain = (id: string) => {
    void useChain
      .getState()
      .duplicateChain(id)
      .catch((e: unknown) => reportChainError(e, 'Could not duplicate the chain'));
  };
  const deleteChain = (id: string) => {
    const last = chains.length === 1;
    void useChain
      .getState()
      .deleteChain(id)
      // Never leave the board without a chain (the board's own effect asks
      // too; ensureActiveChain creates at most one).
      .then(() => (last ? useChain.getState().ensureActiveChain(workspaceId) : undefined))
      .catch((e: unknown) => reportChainError(e, 'Could not delete the chain'));
  };
  const [renaming, setRenaming] = useState<string | null>(() => {
    if (pendingRename !== chainId) return null;
    pendingRename = null;
    return chainId;
  });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setShown(PAGE_SIZE);
      setConfirmDelete(null);
      setRenaming((r) => (r === chainId ? r : null));
    }
  }, [open, chainId]);

  // In-memory filter of the summaries: no IPC per keystroke.
  const filtered = query.trim()
    ? chains.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()))
    : chains;
  const paged = filtered.length > PAGE_THRESHOLD;
  const visible = paged ? filtered.slice(0, shown) : filtered;

  // While a board is loading or failed to open, the summary names it, so the
  // switcher stays usable (F3-ui: switch to another chain from the error state).
  const name = chain?.name ?? chains.find((c) => c.id === chainId)?.name;
  if (name === undefined) return null;

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Workflow size={15} className="flex-shrink-0 text-accent" />
      {renaming === chainId && !readOnly ? (
        <RenameInput
          initial={name}
          className="w-52 text-13 font-semibold"
          onDone={(name) => {
            if (name != null) renameChain(chainId, name);
            setRenaming(null);
          }}
        />
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              onDoubleClick={(e) => {
                e.preventDefault();
                if (readOnly) return;
                setOpen(false);
                setRenaming(chainId);
              }}
              className={cn(
                'group flex min-w-0 max-w-[280px] items-center gap-1.5 rounded-md px-1.5 py-1 text-left outline-none transition-colors',
                'hover:bg-bg-elevated focus-visible:ring-1 focus-visible:ring-accent',
                open && 'bg-bg-elevated',
              )}
              title={readOnly ? 'Switch chain' : 'Switch chain (double-click to rename)'}
            >
              <span className="truncate text-13 font-semibold text-text">{name}</span>
              <ChevronDown
                size={13}
                className={cn(
                  'flex-shrink-0 text-text-muted transition-transform',
                  open && 'rotate-180',
                )}
              />
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              align="start"
              sideOffset={6}
              className="volt-select-content z-[60] w-80 overflow-hidden rounded-lg border border-border bg-bg-elevated shadow-xl shadow-black/20 outline-none"
              onOpenAutoFocus={(e) => e.preventDefault()}
            >
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <Search size={13} className="flex-shrink-0 text-text-muted" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search chains…"
                  className="min-w-0 flex-1 bg-transparent text-13 text-text outline-none placeholder:text-text-muted"
                />
                <span className="text-[10px] tabular-nums text-text-muted">{chains.length}</span>
              </div>

              <ul className="max-h-80 overflow-y-auto p-1">
                {filtered.length === 0 && (
                  <li className="px-3 py-6 text-center text-xs text-text-muted">
                    No chains match “{query}”
                  </li>
                )}
                {visible.map((c) => (
                  <ChainRow
                    key={c.id}
                    chain={c}
                    active={c.id === chainId}
                    running={!!running[c.id]}
                    readOnly={readOnly}
                    renaming={renaming === c.id}
                    confirmingDelete={confirmDelete === c.id}
                    onSelect={() => {
                      setActiveChain(workspaceId, c.id);
                      setOpen(false);
                    }}
                    onRename={() => setRenaming(c.id)}
                    onRenameDone={(name) => {
                      if (name != null) renameChain(c.id, name);
                      setRenaming(null);
                    }}
                    onDuplicate={() => {
                      duplicateChain(c.id);
                      setOpen(false);
                    }}
                    onAskDelete={() => setConfirmDelete(c.id)}
                    onCancelDelete={() => setConfirmDelete(null)}
                    onDelete={() => {
                      deleteChain(c.id);
                      setConfirmDelete(null);
                    }}
                  />
                ))}
                {paged && visible.length < filtered.length && (
                  <li>
                    <button
                      type="button"
                      onClick={() => setShown((n) => n + PAGE_SIZE)}
                      className="w-full rounded-md px-2.5 py-1.5 text-center text-xs text-text-muted hover:bg-bg hover:text-text"
                    >
                      Show more
                    </button>
                  </li>
                )}
              </ul>

              <div className="border-t border-border p-1">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    if (readOnly) return showReadOnlyHint();
                    if (chains.length >= CHAIN_BOARDS_MAX_PER_WORKSPACE) {
                      toast.info(new ChainLimitError().message);
                    } else {
                      createChain();
                    }
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-13 text-text hover:bg-accent/15 disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <Plus size={14} className="text-accent" />
                  New chain
                </button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {renaming !== chainId && !readOnly && (
        <button
          type="button"
          onClick={() => setRenaming(chainId)}
          className="rounded p-1 text-text-muted opacity-60 hover:bg-bg-elevated hover:text-text hover:opacity-100"
          title="Rename chain"
          aria-label="Rename chain"
        >
          <Pencil size={12} />
        </button>
      )}
    </div>
  );
}

function ChainRow({
  chain,
  active,
  running,
  readOnly,
  renaming,
  confirmingDelete,
  onSelect,
  onRename,
  onRenameDone,
  onDuplicate,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  chain: ChainSummary;
  active: boolean;
  running: boolean;
  readOnly: boolean;
  renaming: boolean;
  confirmingDelete: boolean;
  onSelect: () => void;
  onRename: () => void;
  onRenameDone: (name: string | null) => void;
  onDuplicate: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
}) {
  const count = chain.nodeCount;

  if (confirmingDelete) {
    return (
      <li className="flex items-center gap-2 rounded-md bg-error/10 px-2.5 py-2">
        <span className="min-w-0 flex-1 truncate text-xs text-error">Delete “{chain.name}”?</span>
        <button
          type="button"
          onClick={onCancelDelete}
          className="rounded px-2 py-0.5 text-xs text-text-muted hover:bg-bg hover:text-text"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="rounded bg-error px-2 py-0.5 text-xs font-medium text-white hover:bg-error/90"
          autoFocus
        >
          Delete
        </button>
      </li>
    );
  }

  return (
    <li
      className={cn(
        'group flex items-center gap-2 rounded-md px-2.5 py-1.5',
        active ? 'bg-accent/10' : 'hover:bg-bg',
      )}
    >
      <span className="flex w-3.5 flex-shrink-0 justify-center">
        {running ? (
          <Loader2 size={12} className="animate-spin text-accent" />
        ) : active ? (
          <Check size={13} strokeWidth={2.5} className="text-accent" />
        ) : null}
      </span>
      {renaming && !readOnly ? (
        <RenameInput initial={chain.name} className="flex-1 text-13" onDone={onRenameDone} />
      ) : (
        <button type="button" onClick={onSelect} className="min-w-0 flex-1 text-left outline-none">
          <span
            className={cn('block truncate text-13', active ? 'font-medium text-text' : 'text-text')}
          >
            {chain.name}
          </span>
          <span className="block text-[10.5px] text-text-muted">
            {count} request{count === 1 ? '' : 's'} · edited {relativeTime(chain.updatedAt)}
          </span>
        </button>
      )}
      {!renaming && (
        <span className="flex flex-shrink-0 items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
          {!readOnly && (
            <IconButton label="Rename" onClick={onRename}>
              <Pencil size={12} />
            </IconButton>
          )}
          <IconButton label="Duplicate" onClick={onDuplicate} disabled={readOnly}>
            <Copy size={12} />
          </IconButton>
          {!readOnly && (
            <IconButton label="Delete" onClick={onAskDelete} disabled={running} danger>
              <Trash2 size={12} />
            </IconButton>
          )}
        </span>
      )}
    </li>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cn(
        'rounded p-1 text-text-muted hover:bg-bg-elevated disabled:opacity-40',
        danger ? 'hover:text-error' : 'hover:text-text',
      )}
    >
      {children}
    </button>
  );
}

/** Text field that commits on Enter / blur and cancels on Escape. */
function RenameInput({
  initial,
  className,
  onDone,
}: {
  initial: string;
  className?: string;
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
      maxLength={80}
      aria-label="Chain name"
      className={cn(
        'h-7 min-w-0 rounded-md border border-accent bg-bg px-2 text-text outline-none ring-1 ring-accent',
        className,
      )}
    />
  );
}

function relativeTime(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}
