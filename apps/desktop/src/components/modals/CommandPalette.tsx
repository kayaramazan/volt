import { useEffect, useMemo, useState } from 'react';
import { Command } from 'cmdk';
import { Bell, Bot, MessageSquare, Globe, Layers, History, Plug, Puzzle, Search, FileText, FolderPlus, Link2, PanelBottom, PanelRight, Upload, Settings, LogOut } from 'lucide-react';

import { useRequests, useCollections, useSignOut } from '@/hooks/useData';
import { useSelection } from '@/stores/selection';
import { useModals } from '@/stores/modals';
import { chainsOf, reportChainError, useChain } from '@/stores/chain';
import { methodColorClass, cn } from '@/lib/util';
import { GLOBALS_TARGET, NEW_ENV_TARGET, chainIdOfTab, isChainTab } from '@/lib/tabs';
import { useChangeHistoryOpener } from '@/components/history/LastEdited';
import { useCollabAvailability } from '@/hooks/useCollab';
import { useCollab } from '@/stores/collab';
import { useCopyItemLink } from '@/hooks/useShare';

import './command-palette.css';

export function CommandPalette() {
  const { current, close, open } = useModals();
  const isOpen = current.kind === 'command-palette';
  const { workspaceId, requestId, selectRequest, openChainTab, setSidebarTab, responseLayout, setResponseLayout } = useSelection();
  // F4-02: only where the server keeps history (signed in, cloud workspace).
  const openHistory = useChangeHistoryOpener(workspaceId);
  // F5: only where the server has comments / notifications.
  const collab = useCollabAvailability(workspaceId);
  const notificationsOn = useCollab((s) => s.available);
  // F6-01: only for a request that has reached the server.
  const { stateOf: linkStateOf, copy: copyItemLink } = useCopyItemLink(workspaceId);
  const { data: requests } = useRequests(workspaceId);
  const { data: collections } = useCollections(workspaceId);
  const lists = useChain((s) => s.lists);
  const chains = useMemo(
    () => (workspaceId ? chainsOf(lists, workspaceId) : []),
    [lists, workspaceId],
  );
  const [query, setQuery] = useState('');
  const signOut = useSignOut();
  const activeRequest = useMemo(
    () => (requestId ? (requests ?? []).find((r) => r.id === requestId) : undefined),
    [requests, requestId],
  );

  const linkOn = linkStateOf((activeRequest as { remoteRevision?: string } | undefined)?.remoteRevision) === 'ready';

  // Reset query each open
  useEffect(() => {
    if (isOpen) setQuery('');
  }, [isOpen]);
  // F3-02: chain names come from main's summaries, read when the palette opens.
  useEffect(() => {
    if (isOpen && workspaceId) void useChain.getState().loadList(workspaceId).catch(() => undefined);
  }, [isOpen, workspaceId]);

  // Build collection name lookup for breadcrumb
  const collectionNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of collections ?? []) map.set(c.id, c.name);
    return map;
  }, [collections]);

  // Pre-filter on our side before capping the list. Slicing the raw list
  // first meant any request past #50 could never be found by typing.
  const visibleRequests = useMemo(() => {
    const all = requests ?? [];
    const q = query.trim().toLowerCase();
    const filtered = q
      ? all.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            r.url.toLowerCase().includes(q) ||
            r.method.toLowerCase().includes(q) ||
            (r.collectionId && (collectionNames.get(r.collectionId) ?? '').toLowerCase().includes(q)),
        )
      : all;
    return filtered.slice(0, 50);
  }, [requests, query, collectionNames]);

  return (
    <Command.Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      label="Command palette"
      className="cmd-palette"
    >
      <div className="flex items-center gap-2 border-b border-border px-3">
        <Search size={14} className="text-text-muted" />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder="Search requests or run a command…"
          className="flex h-10 w-full bg-transparent text-13 text-text outline-none placeholder:text-text-muted"
        />
      </div>

      <Command.List className="max-h-[380px] overflow-y-auto p-1">
        <Command.Empty className="px-3 py-6 text-center text-xs text-text-muted">
          No results.
        </Command.Empty>

        {visibleRequests.length > 0 && (
          <Command.Group heading="Requests" className="cmd-group">
            {visibleRequests.map((r) => (
              <Command.Item
                key={r.id}
                value={`${r.method} ${r.name} ${r.url} ${r.id}`}
                onSelect={() => {
                  selectRequest(r.id);
                  close();
                }}
                className="cmd-item"
              >
                <FileText size={13} className="text-text-muted" />
                <span
                  className={cn(
                    'w-10 font-mono text-[10px] font-semibold',
                    methodColorClass(r.method),
                  )}
                >
                  {r.method.slice(0, 4)}
                </span>
                <span className="flex-1 truncate text-text">{r.name}</span>
                {r.collectionId && (
                  <span className="truncate text-[10px] text-text-muted">
                    {collectionNames.get(r.collectionId) ?? ''}
                  </span>
                )}
              </Command.Item>
            ))}
          </Command.Group>
        )}

        <Command.Group heading="Actions" className="cmd-group">
          <Command.Item
            value="new request"
            onSelect={() => {
              close();
              open({ kind: 'new-request', collectionId: null });
            }}
            className="cmd-item"
          >
            <FileText size={13} />
            <span>New request</span>
            <kbd className="ml-auto text-[10px] text-text-muted">⌘N</kbd>
          </Command.Item>
          <Command.Item
            value="new collection folder"
            onSelect={() => {
              close();
              open({ kind: 'new-collection', parentId: null });
            }}
            className="cmd-item"
          >
            <FolderPlus size={13} />
            <span>New collection</span>
          </Command.Item>
          {linkOn && activeRequest && (
            <Command.Item
              value="copy link to this request share"
              onSelect={() => {
                close();
                void copyItemLink('r', activeRequest.id);
              }}
              className="cmd-item"
            >
              <Link2 size={13} />
              <span>Copy link to this request</span>
            </Command.Item>
          )}
          {openHistory && activeRequest && (
            <Command.Item
              value="change history for this request versions restore"
              onSelect={() => {
                close();
                openHistory('request', activeRequest.id, activeRequest.name);
              }}
              className="cmd-item"
            >
              <History size={13} />
              <span>Change history for this request</span>
            </Command.Item>
          )}
          {(collab.on || collab.gated) && activeRequest && workspaceId && (
            <Command.Item
              value="comments on this request discuss mention"
              onSelect={() => {
                close();
                open({ kind: 'comments', workspaceId, table: 'request', rowId: activeRequest.id, name: activeRequest.name });
              }}
              className="cmd-item"
            >
              <MessageSquare size={13} />
              <span>Comments on this request</span>
            </Command.Item>
          )}
          {notificationsOn && (
            <Command.Item
              value="open notifications mentions inbox"
              onSelect={() => {
                close();
                open({ kind: 'notifications' });
              }}
              className="cmd-item"
            >
              <Bell size={13} />
              <span>Open notifications</span>
            </Command.Item>
          )}
          <Command.Item
            value="response layout panel right bottom side below toggle"
            onSelect={() => {
              close();
              setResponseLayout(responseLayout === 'right' ? 'bottom' : 'right');
            }}
            className="cmd-item"
          >
            {responseLayout === 'right' ? <PanelBottom size={13} /> : <PanelRight size={13} />}
            <span>{responseLayout === 'right' ? 'Show response at the bottom' : 'Show response on the right'}</span>
          </Command.Item>
          <Command.Item
            value="import postman insomnia openapi curl har"
            onSelect={() => {
              close();
              open({ kind: 'import' });
            }}
            className="cmd-item"
          >
            <Upload size={13} />
            <span>Import…</span>
          </Command.Item>
          <Command.Item
            value="search requests global fuzzy"
            onSelect={() => {
              close();
              open({ kind: 'global-search' });
            }}
            className="cmd-item"
          >
            <Search size={13} />
            <span>Search requests…</span>
            <kbd className="ml-auto text-[10px] text-text-muted">⌘P</kbd>
          </Command.Item>
          <Command.Item
            value="websocket ws scratchpad"
            onSelect={() => {
              close();
              open({ kind: 'websocket' });
            }}
            className="cmd-item"
          >
            <Plug size={13} />
            <span>WebSocket scratchpad…</span>
          </Command.Item>
          <Command.Item
            value="chain runner request flow board workflow"
            onSelect={() => {
              close();
              // Show the Chains list in the sidebar (and the last chain tab when there is one).
              setSidebarTab('chains');
              const last = useSelection.getState().openTabs.filter(isChainTab).pop();
              if (last) openChainTab(chainIdOfTab(last)!);
            }}
            className="cmd-item"
          >
            <Link2 size={13} />
            <span>Show chains</span>
          </Command.Item>
          <Command.Item
            value="new request chain create board"
            onSelect={() => {
              close();
              if (workspaceId) {
                useChain
                  .getState()
                  .createChain(workspaceId)
                  .then((id) => openChainTab(id))
                  .catch((e: unknown) => reportChainError(e, 'Could not create the chain'));
              }
            }}
            className="cmd-item"
          >
            <Link2 size={13} />
            <span>New request chain</span>
          </Command.Item>
          {chains.map((c) => (
            <Command.Item
              key={c.id}
              value={`open chain ${c.name} ${c.id}`}
              onSelect={() => {
                close();
                openChainTab(c.id);
              }}
              className="cmd-item"
            >
              <Link2 size={13} />
              <span>
                Open chain: <span className="font-medium">{c.name}</span>
              </span>
              <span className="ml-auto text-[10px] text-text-muted">
                {c.nodeCount} request{c.nodeCount === 1 ? '' : 's'}
              </span>
            </Command.Item>
          ))}
          <Command.Item
            value="new environment create add"
            onSelect={() => {
              close();
              useSelection.getState().openEnvironmentsTab({ environmentId: NEW_ENV_TARGET });
            }}
            className="cmd-item"
          >
            <Layers size={13} />
            <span>New environment…</span>
          </Command.Item>
          <Command.Item
            value="manage environments edit variables"
            onSelect={() => {
              close();
              useSelection.getState().openEnvironmentsTab();
            }}
            className="cmd-item"
          >
            <Layers size={13} />
            <span>Manage environments…</span>
          </Command.Item>
          <Command.Item
            value="globals view environment variables"
            onSelect={() => {
              close();
              useSelection.getState().openEnvironmentsTab({ environmentId: GLOBALS_TARGET });
            }}
            className="cmd-item"
          >
            <Globe size={13} />
            <span>Globals…</span>
          </Command.Item>
          <Command.Item
            value="plugins extensions transformers"
            onSelect={() => {
              close();
              open({ kind: 'plugins' });
            }}
            className="cmd-item"
          >
            <Puzzle size={13} />
            <span>Plugins…</span>
          </Command.Item>
          <Command.Item
            value="mcp server ai agents claude tools activity"
            onSelect={() => {
              close();
              open({ kind: 'mcp' });
            }}
            className="cmd-item"
          >
            <Bot size={13} />
            <span>MCP server…</span>
          </Command.Item>
          <Command.Item
            value="settings preferences"
            onSelect={() => {
              close();
              open({ kind: 'settings' });
            }}
            className="cmd-item"
          >
            <Settings size={13} />
            <span>Open settings</span>
            <kbd className="ml-auto text-[10px] text-text-muted">⌘,</kbd>
          </Command.Item>
          <Command.Item
            value="sign out logout"
            onSelect={async () => {
              await signOut();
              close();
            }}
            className="cmd-item"
          >
            <LogOut size={13} />
            <span>Sign out</span>
          </Command.Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}
