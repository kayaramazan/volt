import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Folder, Layers, Loader2, Workflow, X } from 'lucide-react';

import { useSelection, activeTabKey } from '@/stores/selection';
import { useChain } from '@/stores/chain';
import { chainIdOfTab, folderIdOfTab, isRequestTab, parseTab } from '@/lib/tabs';
import { isPanelDirty, usePanelDrafts } from '@/stores/panelDrafts';
import { useDrafts, isDraftDirty } from '@/stores/drafts';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { useTabActions } from '@/hooks/useTabActions';
import { useQueries } from '@tanstack/react-query';
import { useCollections } from '@/hooks/useData';
import { voltApi } from '@/lib/volt-api';
import { cn, methodColorClass } from '@/lib/util';

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

const SHORT_METHOD: Record<string, string> = { DELETE: 'DEL', OPTIONS: 'OPT' };

type RequestMeta = { name?: string; method?: string; url?: string; body?: { type?: string } };

/**
 * Strip of open tabs (requests, folders, chain boards, environments) above the
 * main area. Tabs are pills: click to switch, drag to reorder, middle-click or
 * × to close (with a prompt when there are unsaved edits), right-click for
 * Close / Close others / Close to the right / Close all. A dot marks unsaved
 * edits and turns into × on hover, so the tab never changes width.
 */
export function TabStrip() {
  const openTabs = useSelection((s) => s.openTabs);
  const activeKey = useSelection(activeTabKey);
  const workspaceId = useSelection((s) => s.workspaceId);
  const panelDirty = usePanelDrafts((s) => s.dirty);
  const reorderTab = useSelection((s) => s.reorderTab);
  const drafts = useDrafts((s) => s.drafts);
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const { closeTab, closeTabs, closeOtherTabs } = useTabActions();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const tabRefs = useRef(new Map<string, HTMLDivElement>());
  const scroller = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  // Keep the active tab visible: when the active tab changes (sidebar click,
  // history, search, closing a tab…) scroll the strip to it.
  useEffect(() => {
    if (!activeKey) return;
    const id = requestAnimationFrame(() =>
      tabRefs.current.get(activeKey)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );
    return () => cancelAnimationFrame(id);
  }, [activeKey, openTabs.length]);

  // Fade the edges that have more tabs beyond them. Measured on scroll, on
  // resize and when the tabs change, always in the next frame: setting state
  // from a layout effect on every render could feed React's update loop
  // ("Maximum update depth exceeded", which blanked the whole window).
  const edgeFrame = useRef(0);
  const updateEdges = () => {
    if (edgeFrame.current) return;
    edgeFrame.current = requestAnimationFrame(() => {
      edgeFrame.current = 0;
      const el = scroller.current;
      if (!el) return;
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    });
  };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(updateEdges);
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(edgeFrame.current);
      edgeFrame.current = 0;
    };
  }, []);
  // Tabs added, closed, renamed or reordered change the scroll width.
  useEffect(updateEdges, [openTabs]);

  // Each open request tab's meta, in parallel (deduped against the query cache).
  const requestTabs = openTabs.filter(isRequestTab);
  const results = useQueries({
    queries: requestTabs.map((id) => ({
      queryKey: ['request', id],
      queryFn: () => voltApi['apiRequest:get']({ id }),
      staleTime: 60_000,
    })),
  });

  if (openTabs.length === 0) return null;

  function selectTab(id: string) {
    const sel = useSelection.getState();
    const kind = parseTab(id).kind;
    const chainId = chainIdOfTab(id);
    if (kind === 'environments') sel.openEnvironmentsTab();
    else if (kind === 'folder') sel.openFolderTab(folderIdOfTab(id)!);
    else if (chainId) {
      if (workspaceId) sel.openChainTab(chainId);
    } else sel.selectRequest(id);
  }

  function endDrag() {
    setDragIndex(null);
    setOverIndex(null);
  }

  const menuIndex = menu ? openTabs.indexOf(menu.id) : -1;

  return (
    <div className="relative flex h-10 flex-shrink-0 items-stretch border-b border-border bg-bg">
      <div
        ref={scroller}
        role="tablist"
        aria-label="Open tabs"
        onScroll={updateEdges}
        onWheel={(e) => {
          // A plain mouse wheel scrolls the strip sideways.
          const el = scroller.current;
          if (el && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
        }}
        className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2"
      >
        {openTabs.map((id, i) => {
          const kind = parseTab(id).kind;
          const chainId = chainIdOfTab(id);
          let icon: ReactNode;
          let label: ReactNode;
          let title: string | undefined;
          let dirty = false;
          if (kind === 'environments' || kind === 'folder') {
            dirty = isPanelDirty({ dirty: panelDirty }, id);
            if (kind === 'environments') {
              icon = <Layers size={13} aria-hidden />;
              label = 'Environments';
              title = 'Environments';
            } else {
              icon = <Folder size={13} aria-hidden />;
              label = <FolderName workspaceId={workspaceId} collectionId={folderIdOfTab(id)!} />;
            }
          } else if (chainId) {
            icon = <ChainIcon chainId={chainId} />;
            label = <ChainName workspaceId={workspaceId} chainId={chainId} />;
          } else {
            const data = results[requestTabs.indexOf(id)]?.data as RequestMeta | undefined;
            dirty = !readOnly && isDraftDirty(drafts.get(id), data, id);
            const isGrpc = data?.body?.type === 'grpc';
            const method = data?.method ?? 'GET';
            icon = (
              <span
                className={cn(
                  'font-mono text-[10px] font-bold tracking-tight',
                  isGrpc ? 'text-accent' : methodColorClass(method),
                )}
              >
                {isGrpc ? 'gRPC' : (SHORT_METHOD[method] ?? method)}
              </span>
            );
            label = data?.name ?? 'Loading…';
            title = [data?.name, data?.url].filter(Boolean).join('\n') + (dirty ? '\n(unsaved changes)' : '');
          }
          return (
            <Tab
              key={id}
              tabRef={(el) => {
                if (el) tabRefs.current.set(id, el);
                else tabRefs.current.delete(id);
              }}
              active={id === activeKey}
              icon={icon}
              iconTinted={kind !== 'request'}
              label={label}
              title={title}
              dirty={dirty}
              dragging={dragIndex === i}
              dropSide={
                dragIndex !== null && overIndex === i && dragIndex !== i ? (dragIndex < i ? 'right' : 'left') : null
              }
              onSelect={() => selectTab(id)}
              onClose={() => closeTab(id)}
              onContextMenu={(x, y) => setMenu({ id, x, y })}
              onDragStart={(e) => {
                setDragIndex(i);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', `tab:${i}`);
              }}
              onDragOver={(e) => {
                if (dragIndex === null) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (overIndex !== i) setOverIndex(i);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== i) reorderTab(dragIndex, i);
                endDrag();
              }}
              onDragEnd={endDrag}
            />
          );
        })}
      </div>

      {/* Edge fades when tabs overflow. */}
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-bg to-transparent transition-opacity',
          edges.left ? 'opacity-100' : 'opacity-0',
        )}
      />
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-bg to-transparent transition-opacity',
          edges.right ? 'opacity-100' : 'opacity-0',
        )}
      />

      {/* Right-click menu, anchored at the pointer. */}
      <DropdownMenu.Root open={!!menu} onOpenChange={(o) => !o && setMenu(null)}>
        <DropdownMenu.Trigger asChild>
          <span
            aria-hidden
            className="pointer-events-none fixed h-0 w-0"
            style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }}
          />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={2}
            className="z-50 min-w-[180px] rounded-md border border-border bg-bg-elevated p-1 text-xs shadow-lg"
          >
            <MenuItem onSelect={() => menu && closeTab(menu.id)} shortcut={IS_MAC ? '⌘W' : 'Ctrl+W'}>
              Close
            </MenuItem>
            <MenuItem disabled={openTabs.length < 2} onSelect={() => menu && closeOtherTabs(menu.id)}>
              Close others
            </MenuItem>
            <MenuItem
              disabled={menuIndex < 0 || menuIndex >= openTabs.length - 1}
              onSelect={() => closeTabs(openTabs.slice(menuIndex + 1))}
            >
              Close tabs to the right
            </MenuItem>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <MenuItem onSelect={() => closeOtherTabs(null)}>Close all</MenuItem>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

function MenuItem({
  children,
  onSelect,
  disabled,
  shortcut,
}: {
  children: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  shortcut?: string;
}) {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-text outline-none data-[disabled]:cursor-default data-[highlighted]:bg-bg data-[disabled]:opacity-40"
    >
      {children}
      {shortcut && <span className="ml-auto pl-4 text-text-muted">{shortcut}</span>}
    </DropdownMenu.Item>
  );
}

/** One pill. The trailing slot shows the unsaved dot, or × on hover / when active. */
function Tab({
  tabRef,
  active,
  icon,
  iconTinted,
  label,
  title,
  dirty,
  dragging,
  dropSide,
  onSelect,
  onClose,
  onContextMenu,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  tabRef: (el: HTMLDivElement | null) => void;
  active: boolean;
  icon: ReactNode;
  iconTinted: boolean;
  label: ReactNode;
  title?: string;
  dirty: boolean;
  dragging: boolean;
  dropSide: 'left' | 'right' | null;
  onSelect: () => void;
  onClose: () => void;
  onContextMenu: (x: number, y: number) => void;
  onDragStart: (e: DragEvent) => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
  onDragEnd: () => void;
}) {
  return (
    <div
      ref={tabRef}
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      title={title}
      draggable
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      onAuxClick={(e) => {
        // Middle-click closes, like browser tabs.
        if (e.button === 1) {
          e.preventDefault();
          onClose();
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn(
        'group relative flex h-7 min-w-[96px] max-w-[220px] flex-shrink-0 cursor-pointer select-none items-center gap-2 rounded-md border pl-2.5 pr-1 text-13 outline-none transition-colors',
        'focus-visible:ring-1 focus-visible:ring-accent/60',
        active
          ? 'border-border bg-bg-elevated text-text shadow-sm'
          : 'border-transparent text-text-muted hover:bg-bg-elevated/70 hover:text-text',
        dragging && 'opacity-40',
      )}
    >
      {dropSide && (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-y-1 w-0.5 rounded-full bg-accent',
            dropSide === 'left' ? '-left-[3px]' : '-right-[3px]',
          )}
        />
      )}
      <span
        className={cn(
          'flex shrink-0 items-center',
          iconTinted && (active ? 'text-accent' : 'text-text-muted group-hover:text-text'),
        )}
      >
        {icon}
      </span>
      <span className={cn('min-w-0 flex-1 truncate', active && 'font-medium')}>{label}</span>
      <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
        {dirty && (
          <span
            aria-label="Unsaved changes"
            className="h-2 w-2 rounded-full bg-accent transition-opacity group-hover:opacity-0"
          />
        )}
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className={cn(
            'absolute inset-0 flex items-center justify-center rounded text-text-muted transition-opacity hover:bg-border/70 hover:text-text',
            dirty ? 'opacity-0 group-hover:opacity-100' : active ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
          aria-label="Close tab"
          title="Close tab"
        >
          <X size={12} />
        </button>
      </span>
    </div>
  );
}

/** Folder name from the cached collections list. */
function FolderName({ workspaceId, collectionId }: { workspaceId: string | null; collectionId: string }) {
  const { data: collections } = useCollections(workspaceId);
  const name = collections?.find((c) => c.id === collectionId)?.name ?? 'Folder';
  return <span title={name}>{name}</span>;
}

/** Chain icon: a spinner while the chain runs. */
function ChainIcon({ chainId }: { chainId: string }) {
  const running = useChain((s) => !!s.running[chainId]);
  return running ? (
    <Loader2 size={13} className="animate-spin" aria-label="Running" />
  ) : (
    <Workflow size={13} aria-hidden />
  );
}

/** Chain name from the summaries (no board load). */
function ChainName({ workspaceId, chainId }: { workspaceId: string | null; chainId: string }) {
  const name = useChain((s) => (workspaceId ? s.lists[workspaceId]?.find((c) => c.id === chainId)?.name : undefined));
  return <span title={name}>{name ?? 'Chain'}</span>;
}
