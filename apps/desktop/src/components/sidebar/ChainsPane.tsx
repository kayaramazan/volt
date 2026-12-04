import { useEffect, useMemo, useState, type DragEvent } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  ChevronRight,
  Copy,
  FolderInput,
  FolderMinus,
  FolderPlus,
  HardDrive,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';

import { CHAIN_BOARDS_MAX_PER_WORKSPACE, type ChainSummary } from '@volt/shared';

import { RenameInput } from '@/components/chain/ChainTitle';
import { ChainLimitError, chainsOf, reportChainError, useChain } from '@/stores/chain';
import { useSelection } from '@/stores/selection';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { usePlanLimit } from '@/hooks/usePlanLimit';
import { showReadOnlyHint } from '@/stores/readonly';
import { toast } from '@/stores/toasts';
import { onVoltEvent } from '@/lib/volt-api';
import { nearLimitText } from '@/lib/plan';
import { chainTabKey } from '@/lib/tabs';
import { cn } from '@/lib/util';
import {
  FOLDER_MAX,
  PAGE_SIZE,
  PAGE_THRESHOLD,
  chainIdsInFolder,
  folderNames,
  groupChains,
  normalizeFolder,
  pageGroups,
  readCollapsed,
  writeCollapsed,
} from '@/lib/chain/groups';

// F8-07: the near-limit chain toast shows once per workspace per session.
const nearToastShown = new Set<string>();
/** Drop-target id of the ungrouped area while dragging. */
const UNGROUPED = '\u0000ungrouped';

interface Props {
  workspaceId: string;
}

/**
 * Sidebar pane listing the workspace's chains (summaries only: no board is
 * loaded here), grouped by their one-level folder. Click opens a chain as a tab.
 */
export function ChainsPane({ workspaceId }: Props) {
  const lists = useChain((s) => s.lists);
  const running = useChain((s) => s.running);
  const activeChainId = useSelection((s) => s.activeChainId);
  const openChainTab = useSelection((s) => s.openChainTab);
  // F1-02: viewers open, search and run; they cannot create, rename, move,
  // duplicate or delete.
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const chainsMax = usePlanLimit(workspaceId, 'chainBoardsPerWorkspace');

  const chains = chainsOf(lists, workspaceId);
  const loaded = !!lists[workspaceId];
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE_SIZE);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [newGroupFor, setNewGroupFor] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropOver, setDropOver] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(() => readCollapsed(workspaceId));

  // Summaries when the pane opens; while it is open, pulls and restores
  // refresh the list. The listener goes away when the pane unmounts.
  useEffect(() => {
    const store = useChain.getState();
    void store.refreshList(workspaceId).catch((e: unknown) => console.warn('[chain] list failed:', e));
    setCollapsed(readCollapsed(workspaceId));
    setQuery('');
    const off = onVoltEvent((event) => {
      const e = event as { type?: string; table?: string; workspaceId?: string };
      if (e.type === 'data:changed' && e.workspaceId === workspaceId && e.table === 'chain_board') {
        void useChain.getState().refreshList(workspaceId).catch(() => undefined);
      }
    });
    return off;
  }, [workspaceId]);

  const groups = useMemo(() => folderNames(chains), [chains]);
  const grouped = useMemo(() => groupChains(chains, query), [chains, query]);
  const paged = grouped.count > PAGE_THRESHOLD;
  const view = paged ? pageGroups(grouped, shown) : grouped;
  const searching = query.trim().length > 0;

  const toggleGroup = (name: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      writeCollapsed(workspaceId, next, groups);
      return next;
    });
  };

  const createChain = () => {
    if (readOnly) return showReadOnlyHint();
    if (chains.length >= CHAIN_BOARDS_MAX_PER_WORKSPACE) return void toast.info(new ChainLimitError().message);
    useChain
      .getState()
      .createChain(workspaceId)
      .then((id) => {
        openChainTab(id);
        setRenaming(id);
        const near = nearToastShown.has(workspaceId) ? null : nearLimitText('chains', chains.length + 1, chainsMax);
        if (near) {
          nearToastShown.add(workspaceId);
          toast.info(near);
        }
      })
      .catch((e: unknown) => reportChainError(e, 'Could not create the chain'));
  };
  const duplicate = (id: string) => {
    void useChain
      .getState()
      .duplicateChain(id)
      .then((copy) => copy && openChainTab(copy))
      .catch((e: unknown) => reportChainError(e, 'Could not duplicate the chain'));
  };
  const remove = (id: string) => {
    void useChain
      .getState()
      .deleteChain(id)
      .then(() => useSelection.getState().closeTab(chainTabKey(id)))
      .catch((e: unknown) => reportChainError(e, 'Could not delete the chain'));
  };
  const move = (ids: string[], folder: string | null) => {
    if (readOnly) return showReadOnlyHint();
    const f = folder === null ? null : normalizeFolder(folder);
    if (folder !== null && f === null) return;
    void (async () => {
      try {
        for (const id of ids) await useChain.getState().moveChain(id, f);
      } catch (e) {
        reportChainError(e, 'Could not move the chain');
      }
    })();
  };
  const renameGroup = (from: string, to: string | null) => {
    setRenamingGroup(null);
    const next = normalizeFolder(to);
    if (next === null || next === from) return;
    move(chainIdsInFolder(chains, from), next);
    // Keep the collapse state with the renamed group.
    if (collapsed.has(from)) {
      const c = new Set(collapsed);
      c.delete(from);
      c.add(next);
      setCollapsed(c);
      writeCollapsed(workspaceId, c, [...groups.filter((g) => g !== from), next]);
    }
  };

  const dropOn = (target: string | null) => (e: DragEvent) => {
    e.preventDefault();
    const id = dragging;
    setDragging(null);
    setDropOver(null);
    if (!id) return;
    const chain = chains.find((c) => c.id === id);
    if (!chain || normalizeFolder(chain.folder) === target) return;
    move([id], target);
  };
  const dragOver = (key: string) => (e: DragEvent) => {
    if (!dragging || readOnly) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropOver !== key) setDropOver(key);
  };

  const newChainButton = !readOnly && (
    <button
      type="button"
      onClick={createChain}
      className="flex h-7 flex-shrink-0 items-center gap-1 rounded-md border border-border bg-bg-elevated px-2 text-xs text-text hover:border-text-muted/40"
      title="New chain"
      aria-label="New chain"
    >
      <Plus size={12} className="text-accent" />
      New
    </button>
  );

  const renderRow = (c: ChainSummary) => (
    <ChainRow
      key={c.id}
      chain={c}
      active={c.id === activeChainId}
      running={!!running[c.id]}
      readOnly={readOnly}
      groups={groups}
      renaming={renaming === c.id}
      confirmingDelete={confirmDelete === c.id}
      beingDragged={dragging === c.id}
      onOpen={() => openChainTab(c.id)}
      onStartRename={() => (readOnly ? showReadOnlyHint() : setRenaming(c.id))}
      onRenameDone={(name) => {
        if (name != null) useChain.getState().renameChain(c.id, name);
        setRenaming(null);
      }}
      onDuplicate={() => duplicate(c.id)}
      onMove={(folder) => move([c.id], folder)}
      onNewGroup={() => setNewGroupFor(c.id)}
      onAskDelete={() => setConfirmDelete(c.id)}
      onCancelDelete={() => setConfirmDelete(null)}
      onDelete={() => {
        remove(c.id);
        setConfirmDelete(null);
      }}
      onDragStart={() => setDragging(c.id)}
      onDragEnd={() => {
        setDragging(null);
        setDropOver(null);
      }}
    />
  );

  if (loaded && chains.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
        <Workflow size={18} className="text-text-muted" aria-hidden />
        <p className="text-xs text-text-muted">No chains yet. Chain requests to run them in order.</p>
        {!readOnly && (
          <button
            type="button"
            onClick={createChain}
            className="flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-accent/90"
          >
            <Plus size={12} />
            New chain
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 flex items-center gap-1.5 border-b border-border bg-bg px-2 py-1.5">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search size={12} className="pointer-events-none absolute left-2 text-text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(PAGE_SIZE);
            }}
            placeholder="Search chains…"
            aria-label="Search chains"
            className="h-7 w-full rounded-md border border-border bg-bg-elevated pl-7 pr-7 text-xs text-text outline-none placeholder:text-text-muted focus:ring-1 focus:ring-accent"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-1 rounded p-0.5 text-text-muted hover:bg-bg hover:text-text"
              title="Clear search"
              aria-label="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>
        {newChainButton}
      </div>

      {!loaded && <p className="px-3 py-4 text-xs text-text-muted">Loading chains…</p>}
      {loaded && grouped.count === 0 && (
        <p className="px-3 py-6 text-center text-xs text-text-muted">No chains match “{query}”</p>
      )}

      {newGroupFor && (
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <FolderPlus size={13} className="flex-shrink-0 text-text-muted" aria-hidden />
          <RenameInput
            initial=""
            label="New group name"
            placeholder="Group name"
            maxLength={FOLDER_MAX}
            className="h-6 flex-1 text-13"
            onDone={(name) => {
              const id = newGroupFor;
              setNewGroupFor(null);
              if (name != null && normalizeFolder(name)) move([id], name);
            }}
          />
        </div>
      )}

      <div className="px-1 py-1">
        {view.groups.map((g) => {
          const name = g.name!;
          const open = searching || !collapsed.has(name);
          const total = grouped.groups.find((x) => x.name === name)?.chains.length ?? g.chains.length;
          return (
            <div key={name}>
              <div
                onDragOver={dragOver(name)}
                onDragLeave={() => setDropOver(null)}
                onDrop={dropOn(name)}
                className={cn(
                  'group flex items-center rounded px-1.5 py-1 hover:bg-bg-elevated',
                  dropOver === name && 'bg-accent/10 ring-1 ring-accent/40',
                )}
              >
                {renamingGroup === name && !readOnly ? (
                  <div className="flex flex-1 items-center gap-1.5">
                    <ChevronRight size={12} className="flex-shrink-0 text-text-muted" />
                    <RenameInput
                      initial={name}
                      label="Group name"
                      maxLength={FOLDER_MAX}
                      className="h-6 flex-1 text-13"
                      onDone={(next) => renameGroup(name, next)}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => toggleGroup(name)}
                    onDoubleClick={() => (readOnly ? showReadOnlyHint() : setRenamingGroup(name))}
                    aria-expanded={open}
                    title={name}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-13"
                  >
                    <ChevronRight
                      size={12}
                      className={cn('flex-shrink-0 text-text-muted transition-transform', open && 'rotate-90')}
                    />
                    <span className="truncate text-text">{name}</span>
                    <span className="flex-shrink-0 text-[10px] tabular-nums text-text-muted">{total}</span>
                  </button>
                )}
                {!readOnly && renamingGroup !== name && (
                  <Menu label="Group actions">
                    <MenuItem icon={<Pencil size={13} />} onSelect={() => setRenamingGroup(name)}>
                      Rename group
                    </MenuItem>
                    <MenuItem icon={<FolderMinus size={13} />} onSelect={() => move(chainIdsInFolder(chains, name), null)}>
                      Ungroup
                    </MenuItem>
                  </Menu>
                )}
              </div>
              {open && <ul className="ml-3 border-l border-border/60 pl-1">{g.chains.map(renderRow)}</ul>}
            </div>
          );
        })}

        {/* Ungrouped chains: a drop target that removes the group. */}
        <div
          onDragOver={dragOver(UNGROUPED)}
          onDragLeave={() => setDropOver(null)}
          onDrop={dropOn(null)}
          className={cn('min-h-8 rounded', dropOver === UNGROUPED && 'bg-accent/10 ring-1 ring-accent/40')}
        >
          {view.groups.length > 0 && view.ungrouped.length > 0 && (
            <div className="px-1.5 pb-0.5 pt-1.5 text-[10px] font-medium uppercase tracking-wide text-text-muted">
              No group
            </div>
          )}
          <ul>{view.ungrouped.map(renderRow)}</ul>
        </div>

        {paged && view.groups.reduce((n, g) => n + g.chains.length, view.ungrouped.length) < grouped.count && (
          <button
            type="button"
            onClick={() => setShown((n) => n + PAGE_SIZE)}
            className="w-full rounded-md px-2.5 py-1.5 text-center text-xs text-text-muted hover:bg-bg-elevated hover:text-text"
          >
            Show more
          </button>
        )}
      </div>
    </div>
  );
}

function ChainRow({
  chain,
  active,
  running,
  readOnly,
  groups,
  renaming,
  confirmingDelete,
  beingDragged,
  onOpen,
  onStartRename,
  onRenameDone,
  onDuplicate,
  onMove,
  onNewGroup,
  onAskDelete,
  onCancelDelete,
  onDelete,
  onDragStart,
  onDragEnd,
}: {
  chain: ChainSummary;
  active: boolean;
  running: boolean;
  readOnly: boolean;
  groups: string[];
  renaming: boolean;
  confirmingDelete: boolean;
  beingDragged: boolean;
  onOpen: () => void;
  onStartRename: () => void;
  onRenameDone: (name: string | null) => void;
  onDuplicate: () => void;
  onMove: (folder: string | null) => void;
  onNewGroup: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const count = chain.nodeCount;
  const folder = normalizeFolder(chain.folder);

  if (confirmingDelete) {
    return (
      <li className="flex items-center gap-2 rounded-md bg-error/10 px-2 py-1.5">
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
      draggable={!readOnly && !renaming}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `chain:${chain.id}`);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'group relative flex items-center justify-between rounded px-1.5 py-1 hover:bg-bg-elevated',
        active && 'bg-accent/15 hover:bg-accent/20',
        beingDragged && 'opacity-40',
      )}
    >
      {active && <span className="pointer-events-none absolute inset-y-1 left-0 w-0.5 rounded-full bg-accent" />}
      {renaming && !readOnly ? (
        <div className="flex flex-1 items-center gap-1.5">
          <Workflow size={13} className="flex-shrink-0 text-accent" aria-hidden />
          <RenameInput initial={chain.name} className="h-6 flex-1 text-13" onDone={onRenameDone} />
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          onDoubleClick={onStartRename}
          title={chain.name}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-13 outline-none focus-visible:ring-1 focus-visible:ring-accent"
        >
          {running ? (
            <Loader2 size={13} className="flex-shrink-0 animate-spin text-accent" aria-label="Running" />
          ) : (
            <Workflow size={13} className={cn('flex-shrink-0', active ? 'text-accent' : 'text-text-muted')} aria-hidden />
          )}
          <span className={cn('truncate text-text', active && 'font-medium')}>{chain.name}</span>
          {chain.localOnly && (
            <span title="Kept on this device only (not synced)" className="flex-shrink-0 text-text-muted">
              <HardDrive size={11} aria-hidden />
              <span className="sr-only">On this device only</span>
            </span>
          )}
          <span className="ml-auto flex-shrink-0 pl-1 text-[10px] tabular-nums text-text-muted">
            {count} request{count === 1 ? '' : 's'}
          </span>
        </button>
      )}
      {!renaming && !readOnly && (
        <Menu label="Chain actions">
          <MenuItem icon={<Pencil size={13} />} onSelect={onStartRename}>
            Rename
          </MenuItem>
          <MenuItem icon={<Copy size={13} />} onSelect={onDuplicate}>
            Duplicate
          </MenuItem>
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className={cn(ITEM, 'text-text')}>
              <FolderInput size={13} />
              <span className="flex-1">Move to group</span>
              <ChevronRight size={12} className="text-text-muted" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                sideOffset={4}
                className="z-50 max-h-64 min-w-[140px] overflow-y-auto rounded-md border border-border bg-bg-elevated p-1 text-xs shadow-lg"
              >
                {groups
                  .filter((g) => g !== folder)
                  .map((g) => (
                    <MenuItem key={g} icon={<FolderInput size={13} />} onSelect={() => onMove(g)}>
                      <span className="max-w-[180px] truncate">{g}</span>
                    </MenuItem>
                  ))}
                <MenuItem icon={<FolderPlus size={13} />} onSelect={onNewGroup}>
                  New group…
                </MenuItem>
                {folder && (
                  <MenuItem icon={<FolderMinus size={13} />} onSelect={() => onMove(null)}>
                    Remove from group
                  </MenuItem>
                )}
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          <MenuItem icon={<Trash2 size={13} />} onSelect={onAskDelete} disabled={running} destructive>
            Delete
          </MenuItem>
        </Menu>
      )}
    </li>
  );
}

const ITEM =
  'flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 outline-none data-[highlighted]:bg-bg data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50';

function Menu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          className="flex-shrink-0 rounded p-1 text-text-muted opacity-0 hover:bg-bg focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
          aria-label={label}
          title={label}
        >
          <MoreHorizontal size={12} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          // Keep focus where the chosen action put it (e.g. the rename field).
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="z-50 min-w-[160px] rounded-md border border-border bg-bg-elevated p-1 text-xs shadow-lg"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function MenuItem({
  icon,
  onSelect,
  disabled,
  destructive,
  children,
}: {
  icon: React.ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      disabled={disabled}
      className={cn(ITEM, destructive ? 'text-error' : 'text-text')}
    >
      {icon}
      {children}
    </DropdownMenu.Item>
  );
}
