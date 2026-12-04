import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Layers, Loader2, Server, Workflow, X } from 'lucide-react';

import { useSelection, activeTabKey } from '@/stores/selection';
import { useChain } from '@/stores/chain';
import { chainIdOfTab, isRequestTab, mocksIdOfTab, parseTab } from '@/lib/tabs';
import { isPanelDirty, usePanelDrafts } from '@/stores/panelDrafts';
import { useDrafts, isDraftDirty } from '@/stores/drafts';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { useTabActions } from '@/hooks/useTabActions';
import { useQueries } from '@tanstack/react-query';
import { useCollections } from '@/hooks/useData';
import { voltApi } from '@/lib/volt-api';
import { cn, methodColorClass } from '@/lib/util';

/**
 * Strip of open tabs (requests and chain boards) above the main area. Click a tab to switch;
 * × (or middle-click) closes — with a prompt when the tab has unsaved edits.
 * A bullet (•) marks tabs whose draft differs from the saved request.
 * Tabs can be dragged to reorder.
 */
export function TabStrip() {
  const openTabs = useSelection((s) => s.openTabs);
  const activeKey = useSelection(activeTabKey);
  const workspaceId = useSelection((s) => s.workspaceId);
  const selectRequest = useSelection((s) => s.selectRequest);
  const openChainTab = useSelection((s) => s.openChainTab);
  const openEnvironmentsTab = useSelection((s) => s.openEnvironmentsTab);
  const openMocksTab = useSelection((s) => s.openMocksTab);
  const panelDirty = usePanelDrafts((s) => s.dirty);
  const reorderTab = useSelection((s) => s.reorderTab);
  const drafts = useDrafts((s) => s.drafts);
  const readOnly = useWorkspaceReadOnly(useSelection((s) => s.workspaceId));
  const { closeTab, closeOtherTabs } = useTabActions();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const tabRefs = useRef(new Map<string, HTMLDivElement>());

  // Keep the active tab visible: when the active request changes (sidebar
  // click, history, search, closing a tab…) scroll the strip to it.
  useEffect(() => {
    if (!activeKey) return;
    const id = requestAnimationFrame(() =>
      tabRefs.current.get(activeKey)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );
    return () => cancelAnimationFrame(id);
  }, [activeKey, openTabs.length]);

  // Fetch each open tab's request meta in parallel — cheap because TanStack
  // dedups against existing query cache.
  // Chain and panel tabs are not requests: only request ids are fetched.
  const requestTabs = openTabs.filter(isRequestTab);
  const results = useQueries({
    queries: requestTabs.map((id) => ({
      queryKey: ['request', id],
      queryFn: () => voltApi['apiRequest:get']({ id }),
      staleTime: 60_000,
    })),
  });

  if (openTabs.length === 0) return null;

  function handleDragStart(i: number, e: DragEvent) {
    setDragIndex(i);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `tab:${i}`);
  }
  function handleDragOver(i: number, e: DragEvent) {
    if (dragIndex === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (overIndex !== i) setOverIndex(i);
  }
  function handleDrop(i: number, e: DragEvent) {
    e.preventDefault();
    if (dragIndex !== null && dragIndex !== i) reorderTab(dragIndex, i);
    setDragIndex(null);
    setOverIndex(null);
  }
  function handleDragEnd() {
    setDragIndex(null);
    setOverIndex(null);
  }

  return (
    <div className="flex h-9 items-stretch border-b border-border bg-bg">
    <div role="tablist" className="no-scrollbar flex min-w-0 flex-1 items-center gap-px overflow-x-auto">
      {openTabs.map((id, i) => {
        const chainId = chainIdOfTab(id);
        const active = id === activeKey;
        const tabProps = {
          ref: (el: HTMLDivElement | null) => {
            if (el) tabRefs.current.set(id, el);
            else tabRefs.current.delete(id);
          },
          'aria-selected': active,
          role: 'tab',
          draggable: true,
          onDragStart: (e: DragEvent) => handleDragStart(i, e),
          onDragOver: (e: DragEvent) => handleDragOver(i, e),
          onDrop: (e: DragEvent) => handleDrop(i, e),
          onDragEnd: handleDragEnd,
          onAuxClick: (e: React.MouseEvent) => {
            // Middle-click closes, like browser tabs.
            if (e.button === 1) {
              e.preventDefault();
              closeTab(id);
            }
          },
          onContextMenu: (e: React.MouseEvent) => {
            e.preventDefault();
            if (openTabs.length > 1 && confirm('Close all other tabs?')) closeOtherTabs(id);
          },
        } as const;
        const tabClass = cn(
          'group relative flex h-full cursor-pointer select-none items-center gap-1.5 border-r border-border px-2.5 text-13',
          active
            ? 'bg-bg-elevated text-text'
            : 'bg-bg text-text-muted hover:bg-bg-elevated/60 hover:text-text',
          dragIndex === i && 'opacity-40',
          overIndex === i && dragIndex !== null && dragIndex !== i && 'ring-1 ring-inset ring-accent/60',
        );
        const closeBtn = (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              closeTab(id);
            }}
            className={cn(
              'ml-1 rounded p-0.5 text-text-muted hover:bg-bg group-hover:opacity-100',
              active ? 'opacity-60' : 'opacity-0',
            )}
            aria-label="Close tab"
            title="Close tab"
          >
            <X size={11} />
          </button>
        );
        const panel = parseTab(id).kind;
        if (panel === 'environments' || panel === 'mocks') {
          const dirty = isPanelDirty({ dirty: panelDirty }, id);
          return (
            <div
              key={id}
              {...tabProps}
              onClick={() => (panel === 'environments' ? openEnvironmentsTab() : openMocksTab(mocksIdOfTab(id)!))}
              className={tabClass}
            >
              {active && <span className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-accent" />}
              {panel === 'environments' ? (
                <>
                  <Layers size={12} className="text-accent" aria-hidden />
                  <span className="max-w-[140px] truncate">Environments</span>
                </>
              ) : (
                <MocksTabLabel workspaceId={workspaceId} collectionId={mocksIdOfTab(id)!} />
              )}
              {dirty && <span className="text-accent" aria-label="Unsaved changes">•</span>}
              {closeBtn}
            </div>
          );
        }
        if (chainId) {
          return (
            <div key={id} {...tabProps} onClick={() => workspaceId && openChainTab(chainId)} className={tabClass}>
              {active && <span className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-accent" />}
              <ChainTabLabel workspaceId={workspaceId} chainId={chainId} />
              {closeBtn}
            </div>
          );
        }
        const data = results[requestTabs.indexOf(id)]?.data as
          | { name?: string; method?: string; body?: { type?: string } }
          | undefined;
        const dirty = !readOnly && isDraftDirty(drafts.get(id), data, id);
        const isGrpc = data?.body?.type === 'grpc';
        const label = isGrpc ? 'gRPC' : (data?.method ?? 'GET').slice(0, 4);
        return (
          <div
            key={id}
            {...tabProps}
            onClick={() => selectRequest(id)}
            title={dirty ? `${data?.name ?? ''} (unsaved changes)` : data?.name}
            className={tabClass}
          >
            {active && (
              <span className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-accent" />
            )}
            <span className={cn('font-mono text-[9px] font-semibold', isGrpc ? 'text-accent' : methodColorClass(data?.method ?? 'GET'))}>
              {label}
            </span>
            <span className="max-w-[140px] truncate">{data?.name ?? 'Loading…'}</span>
            {dirty && <span className="text-accent" aria-label="Unsaved changes">•</span>}
            {closeBtn}
          </div>
        );
      })}
    </div>
    </div>
  );
}

/** Mocks tab label: icon and "Mocks · <collection>" (from the cached collections list). */
function MocksTabLabel({ workspaceId, collectionId }: { workspaceId: string | null; collectionId: string }) {
  const { data: collections } = useCollections(workspaceId);
  const name = collections?.find((c) => c.id === collectionId)?.name;
  const label = name ? `Mocks · ${name}` : 'Mocks';
  return (
    <>
      <Server size={12} className="text-accent" aria-hidden />
      <span className="max-w-[160px] truncate" title={label}>
        {label}
      </span>
    </>
  );
}

/** Chain tab label: icon, name (from the summaries, no board load) and a spinner while it runs. */
function ChainTabLabel({ workspaceId, chainId }: { workspaceId: string | null; chainId: string }) {
  const name = useChain((s) => (workspaceId ? s.lists[workspaceId]?.find((c) => c.id === chainId)?.name : undefined));
  const running = useChain((s) => !!s.running[chainId]);
  return (
    <>
      {running ? (
        <Loader2 size={12} className="animate-spin text-accent" aria-label="Running" />
      ) : (
        <Workflow size={12} className="text-accent" aria-hidden />
      )}
      <span className="max-w-[140px] truncate" title={name}>
        {name ?? 'Chain'}
      </span>
    </>
  );
}
