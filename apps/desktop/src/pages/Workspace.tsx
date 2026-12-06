import { lazy, Suspense, useEffect, useRef } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { useQueryClient } from '@tanstack/react-query';

import { Sidebar } from '@/components/sidebar/Sidebar';
import { RequestEditor } from '@/components/request/RequestEditor';
import { GrpcRequestEditor } from '@/components/request/GrpcRequestEditor';
import { ResponseViewer } from '@/components/response/ResponseViewer';
import { TabStrip } from '@/components/layout/TabStrip';
import { EmptyState } from '@/components/layout/EmptyState';
import { ConflictBanner } from '@/components/conflict/ConflictBanner';
import { ChainBoard } from '@/components/chain/ChainBoard';
import { useCollections, useRequest, useRequests, useSyncStatus, useWorkspaces } from '@/hooks/useData';
import { useSelection } from '@/stores/selection';
import { useChain } from '@/stores/chain';
import { isChainTab, isFolderTab, parseTab } from '@/lib/tabs';
import { useDrafts } from '@/stores/drafts';
import { stashDisplayBody } from '@/lib/response-body';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { useFolderLocks } from '@/hooks/useFolderLocks';
import { isFolderLocked } from '@/lib/folder-acl';
import { ReadOnlyContext, readOnlyCause } from '@/lib/readonly';
import { planStripsNeeded, planStatusOf } from '@/lib/plan';

// Environments and Folder tabs (formerly modals): loaded the first time one is shown.
const EnvironmentsPanel = lazy(() => import('@/components/panels/EnvironmentsPanel'));
const FolderPage = lazy(() => import('@/components/folder/FolderPage'));

// F1-02: viewer-only hint strip, loaded only for view-only workspaces.
const ReadOnlyHint = lazy(() => import('@/components/readonly/ReadOnlyUi').then((m) => ({ default: m.ReadOnlyHint })));
// F8-07: plan strips (refusals, plan read-only, grace), loaded only when one applies.
const PlanStrips = lazy(() => import('@/components/plan/PlanUi').then((m) => ({ default: m.PlanStrips })));

/**
 * Store a send result: metadata goes to the drafts store, the body payload is
 * parked for the response viewer (F0.5 P-02, renderer keeps one body).
 */
function splitResponse(r: unknown): unknown {
  if (!r || typeof r !== 'object' || !('body' in r)) return r;
  const { body, ...meta } = r as { body?: unknown; responseId?: string };
  if (body && meta.responseId) stashDisplayBody(meta.responseId, body as never);
  return meta;
}

interface Props {
  workspaceId: string;
}

/**
 * Two-column layout: sidebar | (request editor stacked above response viewer).
 * Sidebar is resizable horizontally; request/response split is resizable
 * vertically.
 */
export function Workspace({ workspaceId }: Props) {
  const {
    requestId,
    activeChainId,
    activePanelKey,
    responsePanelOpen,
    sidebarOpen,
    setResponsePanelOpen,
    pruneTabs,
    pruneChainTabs,
    pruneFolderTabs,
  } = useSelection();
  const setLastResponse = useDrafts((s) => s.setLastResponse);
  const inFlight = useDrafts((s) => s.inFlight);
  const qc = useQueryClient();
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const { data: workspaces } = useWorkspaces();
  const { data: syncStatus } = useSyncStatus();
  const planReadOnly = readOnlyCause(workspaces, workspaceId) === 'plan';
  const plan = planStatusOf(syncStatus);
  const showPlanStrips = planStripsNeeded(plan, workspaces, workspaceId);

  // Keep the persisted tab list honest: a request can disappear underneath
  // an open tab (deleted from the sidebar, removed by a sync pull, parent
  // collection deleted, local DB recreated). The list query is the source of
  // truth for "what exists" — prune whenever it changes.
  const { data: requests } = useRequests(workspaceId);
  useEffect(() => {
    if (!requests) return;
    const ids = new Set(requests.map((r) => r.id));
    pruneTabs(ids);
    // Drop drafts/responses for anything that's gone so they don't resurface.
    const { drafts, forgetRequest } = useDrafts.getState();
    for (const id of drafts.keys()) if (!ids.has(id)) forgetRequest(id);
  }, [requests, pruneTabs]);

  // Folder tabs for collections that no longer exist close.
  const { data: collections } = useCollections(workspaceId);
  useEffect(() => {
    if (!collections || !useSelection.getState().openTabs.some(isFolderTab)) return;
    pruneFolderTabs(new Set(collections.map((c) => c.id)));
  }, [collections, pruneFolderTabs]);

  // The chain store's "active chain" follows the active chain tab (conflict
  // notices and the MCP bridge key off it).
  useEffect(() => {
    if (activeChainId) useChain.getState().setActiveChain(workspaceId, activeChainId);
  }, [workspaceId, activeChainId]);

  // Chain tabs for chains that no longer exist (deleted, removed by a pull)
  // close. Driven by the summaries; no work while no chain tab is open.
  useEffect(() => {
    const prune = () => {
      const list = useChain.getState().lists[workspaceId];
      if (!list || !useSelection.getState().openTabs.some(isChainTab)) return;
      pruneChainTabs(new Set(list.map((c) => c.id)));
    };
    prune();
    return useChain.subscribe((s, prev) => {
      if (s.lists[workspaceId] !== prev.lists[workspaceId]) prune();
    });
  }, [workspaceId, pruneChainTabs]);

  // Each request's last response is cached by requestId in the drafts store,
  // so switching between requests shows each one's own response (or nothing
  // if it hasn't been sent yet in this session).
  const response = useDrafts((s) => (requestId ? (s.lastResponses.get(requestId) ?? null) : null));
  const sending = !!(requestId && inFlight.get(requestId));
  // F6-02: the open request sits in a folder this user may not edit.
  const folderLocks = useFolderLocks(workspaceId);
  const activeRequest = requestId ? requests?.find((r) => r.id === requestId) : undefined;
  const folderLocked = !readOnly && isFolderLocked(folderLocks, (activeRequest as { collectionId?: string | null } | undefined)?.collectionId);

  return (
    <div className="flex h-full flex-col">
      <ConflictBanner workspaceId={workspaceId} />
      {showPlanStrips && (
        <Suspense fallback={null}>
          <PlanStrips workspaceId={workspaceId} />
        </Suspense>
      )}

      <PanelGroup direction="horizontal" className="flex-1">
        {sidebarOpen && (
          <>
            <Panel defaultSize={20} minSize={14} maxSize={35}>
              <Sidebar workspaceId={workspaceId} />
            </Panel>
            <PanelResizeHandle className="w-px bg-border transition-colors hover:bg-accent/40" />
          </>
        )}

        <Panel defaultSize={80} minSize={40}>
          <div className="flex h-full flex-col bg-bg">
            {(readOnly || folderLocked) && (
              <Suspense fallback={null}>
                <ReadOnlyHint plan={planReadOnly} folder={folderLocked} />
              </Suspense>
            )}
            <TabStrip />
            {activePanelKey ? (
              <div className="min-h-0 flex-1">
                <Suspense fallback={null}>
                  <ActivePanel tabKey={activePanelKey} workspaceId={workspaceId} />
                </Suspense>
              </div>
            ) : activeChainId ? (
              <div className="min-h-0 flex-1">
                <ChainBoard workspaceId={workspaceId} chainId={activeChainId} />
              </div>
            ) : requestId ? (
              <EditorPane
                requestId={requestId}
                workspaceId={workspaceId}
                responsePanelOpen={responsePanelOpen}
                onResponse={(r) => {
                  setLastResponse(requestId, splitResponse(r));
                  setResponsePanelOpen(true);
                  // Main just recorded a history row — refresh the History pane.
                  qc.invalidateQueries({ queryKey: ['history', workspaceId] });
                }}
                response={response}
                sending={sending}
              />
            ) : (
              <EmptyState />
            )}
          </div>
        </Panel>
      </PanelGroup>
    </div>
  );
}

function ActivePanel({ tabKey, workspaceId }: { tabKey: string; workspaceId: string }) {
  const tab = parseTab(tabKey);
  if (tab.kind === 'environments') return <EnvironmentsPanel key={workspaceId} workspaceId={workspaceId} />;
  if (tab.kind === 'folder') return <FolderPage key={`${workspaceId}:${tab.id}`} workspaceId={workspaceId} collectionId={tab.id} />;
  return null;
}

function EditorPane({
  requestId,
  workspaceId,
  responsePanelOpen,
  onResponse,
  response,
  sending,
}: {
  requestId: string;
  workspaceId: string;
  responsePanelOpen: boolean;
  onResponse: (r: unknown) => void;
  response: unknown;
  sending: boolean;
}) {
  // RequestEditor fills this with its send action so the response viewer's
  // "Send again" (body no longer available) can run the request.
  const sendRef = useRef<(() => void) | null>(null);
  const workspaceReadOnly = useWorkspaceReadOnly(workspaceId);
  const folderLocks = useFolderLocks(workspaceId);
  // Peek at the saved row so we can dispatch on body.type. gRPC requests get a
  // dedicated editor that owns the full pane (no separate ResponseViewer — the
  // gRPC response renders inside its own Response tab).
  const { data: saved } = useRequest(requestId);
  // F6-02: also read-only inside a folder this user may not edit.
  const readOnly = workspaceReadOnly || isFolderLocked(folderLocks, (saved as { collectionId?: string | null } | undefined)?.collectionId);
  const responseLayout = useSelection((s) => s.responseLayout);
  const isGrpc = (saved?.body as { type?: string } | undefined)?.type === 'grpc';

  if (isGrpc) {
    return (
      <ReadOnlyContext.Provider value={readOnly}>
        <GrpcRequestEditor requestId={requestId} workspaceId={workspaceId} />
      </ReadOnlyContext.Provider>
    );
  }

  // 'right' puts the response beside the request. Each layout remembers its own sizes
  // (autoSaveId), and the key remounts the group so the direction change is clean.
  const side = responseLayout === 'right';
  return (
    <PanelGroup
      key={responseLayout}
      direction={side ? 'horizontal' : 'vertical'}
      autoSaveId={`volt:editor-split:${responseLayout}`}
      className="flex-1"
    >
      <Panel id="request" order={1} defaultSize={side ? 50 : 60} minSize={side ? 30 : 25}>
        <RequestEditor
          requestId={requestId}
          workspaceId={workspaceId}
          onResponse={onResponse}
          sendRef={sendRef}
        />
      </Panel>
      {responsePanelOpen && (
        <>
          <PanelResizeHandle className={side ? 'w-px bg-border transition-colors hover:bg-accent/40' : 'h-px bg-border transition-colors hover:bg-accent/40'} />
          <Panel id="response" order={2} defaultSize={side ? 50 : 40} minSize={side ? 30 : 15}>
            <ResponseViewer
              response={response as never}
              loading={sending}
              requestId={requestId}
              onSendAgain={() => sendRef.current?.()}
            />
          </Panel>
        </>
      )}
    </PanelGroup>
  );
}
