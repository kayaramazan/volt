import {
  Bot,
  Zap,
  Search,
  RefreshCw,
  AlertCircle,
  WifiOff,
  Cloud,
  CloudOff,
  Globe,
  Plus,
  Server,
  Settings2,
  Workflow,
} from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { useAuthStatus, useEnvironments, useMockStatus, useSetActiveEnv, useActiveEnv, useSyncStatus, useWorkspaces } from '@/hooks/useData';
import { useSelection } from '@/stores/selection';
import { useModals } from '@/stores/modals';
import { voltApi } from '@/lib/volt-api';
import { useMcpInfo } from '@/components/modals/McpModal';
import { lazy, Suspense } from 'react';
import { readOnlyCause } from '@/lib/readonly';
import { planStatusOf, syncTooltipPlanLine } from '@/lib/plan';
import { NotificationsBell } from '@/components/collab/CollabBar';

// F1-02: viewer-only UI, loaded only when a viewer workspace is shown.
const ViewerBadge = lazy(() => import('@/components/readonly/ReadOnlyUi').then((m) => ({ default: m.ViewerBadge })));
const ViewOnlyPending = lazy(() =>
  import('@/components/readonly/ReadOnlyUi').then((m) => ({ default: m.ViewOnlyPending })),
);
// F8-07: plan read-only badge, loaded only when a plan read-only workspace is shown.
const PlanReadOnlyBadge = lazy(() =>
  import('@/components/plan/PlanUi').then((m) => ({ default: m.PlanReadOnlyBadge })),
);
const TrialToastWatcher = lazy(() =>
  import('@/components/plan/PlanUi').then((m) => ({ default: m.TrialToastWatcher })),
);
/** Desktop-only sync status field (F1-02), not in the shared contract. */
type ViewOnlyStatus = { viewOnlyPending?: { count: number; workspaceIds: string[] } };

/**
 * Top navigation bar.
 *
 * Sections, left → right:
 *   ⚡ Volt logo
 *   Workspace dropdown
 *   Environment dropdown
 *   Sync status indicator (animated when syncing)
 *   ⌘K command palette opener
 *   User menu (account, settings, sign out)
 */
export function TopBar() {
  const { data: workspaces } = useWorkspaces();
  const { workspaceId, setWorkspaceId, mainView, setMainView } = useSelection();
  const { data: environments } = useEnvironments(workspaceId);
  const { data: activeEnv } = useActiveEnv(workspaceId);
  const setActiveEnvM = useSetActiveEnv();
  const { data: syncStatus } = useSyncStatus();
  const { data: authStatus } = useAuthStatus();
  const { open: openModal } = useModals();

  // Build workspace options — flat list of personal + team
  const workspaceOptions = [
    ...(workspaces?.personal ?? []).map((w) => ({
      value: w.id,
      label: w.name,
    })),
    ...(workspaces?.team ?? []).map((w) => ({
      value: w.id,
      // The list response from the local DB only carries `ownerTeamId`, not
      // the team name (Postgres-side joined query lands in v1.1).
      label: `${w.name} · Team`,
    })),
  ];
  // Only once the list is loaded: personal workspaces never show the badge.
  const cause = readOnlyCause(workspaces, workspaceId);
  const isViewer = cause === 'viewer';
  const viewOnlyPending = (syncStatus as ViewOnlyStatus | undefined)?.viewOnlyPending;
  // F8-03/04: plan read-only pending edits and rows kept on this device.
  const plan = planStatusOf(syncStatus);
  const planPending = plan?.pending;
  const refusedCount = plan?.refused.reduce((n, r) => n + r.count, 0) ?? 0;
  const trialing = plan?.account?.personal.state === 'trial' || plan?.account?.company?.state === 'trial';
  const lockedPending = (viewOnlyPending?.count ?? 0) + (planPending?.count ?? 0);

  const envOptions = [
    { value: '', label: 'No environment' },
    ...(environments ?? []).map((e) => ({ value: e.id, label: e.name })),
  ];

  return (
    <header className="titlebar flex h-10 items-center justify-between gap-2 border-b border-border bg-bg-elevated px-3">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5">
          <Zap size={14} className="text-accent" />
          <span className="text-13 font-semibold tracking-tight text-text">Volt</span>
        </div>

        <div className="h-4 w-px bg-border" />

        {workspaceOptions.length > 0 ? (
          <Select
            value={workspaceId ?? ''}
            onChange={(e) => setWorkspaceId(e.target.value)}
            options={workspaceOptions}
            className="w-44"
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => openModal({ kind: 'new-workspace' })}
          >
            New workspace
          </Button>
        )}
        {isViewer && (
          <Suspense fallback={null}>
            <ViewerBadge />
          </Suspense>
        )}
        {trialing && (
          <Suspense fallback={null}>
            <TrialToastWatcher />
          </Suspense>
        )}
        {cause === 'plan' && (
          <Suspense fallback={null}>
            <PlanReadOnlyBadge />
          </Suspense>
        )}

        <Button
          size="sm"
          variant="ghost"
          onClick={() => openModal({ kind: 'new-workspace' })}
          title="New workspace"
        >
          <Plus size={13} />
        </Button>

        <Select
          value={activeEnv?.environmentId ?? ''}
          onChange={(e) =>
            setActiveEnvM.mutate({
              workspaceId: workspaceId!,
              environmentId: e.target.value || null,
            })
          }
          options={envOptions}
          disabled={!workspaceId}
          className="w-40"
        />

        <Button
          size="sm"
          variant="ghost"
          disabled={!workspaceId}
          onClick={() =>
            openModal({ kind: 'edit-environment', environmentId: activeEnv?.environmentId ?? null })
          }
          title="Manage environments"
        >
          <Settings2 size={13} />
        </Button>

        <Button
          size="sm"
          variant="ghost"
          onClick={() => openModal({ kind: 'globals' })}
          title="Globals (set by scripts)"
        >
          <Globe size={13} />
        </Button>
      </div>

      <div className="flex items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={!workspaceId}
          onClick={() => setMainView(mainView === 'chain' ? 'requests' : 'chain')}
          title="Request chain board"
          className={mainView === 'chain' ? 'bg-accent/15 text-accent hover:bg-accent/20 hover:text-accent' : undefined}
        >
          <Workflow size={13} />
          <span className="text-xs">Chain</span>
        </Button>

        {/* View-only pending changes replace the "Synced" pill; real errors still show. */}
        {!(authStatus?.loggedIn && lockedPending > 0 && syncStatus?.state === 'synced') && (
          <SyncIndicator
            status={syncStatus}
            loggedIn={authStatus?.loggedIn ?? false}
            planLine={refusedCount > 0 ? syncTooltipPlanLine(refusedCount) : null}
          />
        )}
        {authStatus?.loggedIn && viewOnlyPending && viewOnlyPending.count > 0 && (
          <Suspense fallback={null}>
            <ViewOnlyPending count={viewOnlyPending.count} workspaceIds={viewOnlyPending.workspaceIds} />
          </Suspense>
        )}
        {authStatus?.loggedIn && planPending && planPending.count > 0 && (
          <Suspense fallback={null}>
            <ViewOnlyPending plan count={planPending.count} workspaceIds={planPending.workspaceIds} />
          </Suspense>
        )}
        <MockIndicator />
        <McpIndicator />
        <NotificationsBell />

        <Button
          size="sm"
          variant="ghost"
          onClick={() => openModal({ kind: 'command-palette' })}
          title="Open command palette (⌘K)"
        >
          <Search size={13} />
          <span className="text-xs text-text-muted">⌘K</span>
        </Button>

        <Button
          size="sm"
          variant="ghost"
          onClick={() => openModal({ kind: 'settings' })}
          title="Settings"
        >
          {authStatus?.name ? authStatus.name.slice(0, 1).toUpperCase() : '?'}
        </Button>
      </div>
    </header>
  );
}

function SyncIndicator({
  status,
  loggedIn,
  planLine = null,
}: {
  status: { state?: string; pendingChanges?: number } | undefined;
  loggedIn: boolean;
  /** F8-03: permanent tooltip line for rows kept on this device (never turns red). */
  planLine?: string | null;
}) {
  const { workspaceId } = useSelection();
  const { open: openModal } = useModals();

  if (!loggedIn) {
    return (
      <div
        className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-text-muted"
        title="Working offline. Data stays on this machine."
      >
        <WifiOff size={12} />
        <span>Offline</span>
      </div>
    );
  }
  const state = status?.state ?? 'offline';
  const pending = status?.pendingChanges ?? 0;

  const config = {
    syncing: { icon: <RefreshCw size={12} className="animate-spin" />, label: 'Syncing…', cls: 'text-info' },
    synced: { icon: <Cloud size={12} />, label: 'Synced', cls: 'text-success' },
    conflict: { icon: <AlertCircle size={12} />, label: 'Conflict', cls: 'text-warning' },
    error: { icon: <CloudOff size={12} />, label: 'Sync error', cls: 'text-error' },
    offline: { icon: <WifiOff size={12} />, label: 'Offline', cls: 'text-text-muted' },
  } as const;

  const c = config[state as keyof typeof config] ?? config.offline;

  // In the conflict state, clicking the pill opens the resolution modal
  // instead of triggering another sync (which won't clear the conflict
  // until the user picks restore-or-dismiss for each row).
  const isConflict = state === 'conflict';
  const onClick = () => {
    if (isConflict && workspaceId) {
      openModal({ kind: 'conflicts', workspaceId });
    } else {
      void voltApi['sync:force']({});
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-xs hover:bg-bg ${c.cls}`}
      title={
        isConflict
          ? 'Click to review and resolve conflicts.'
          : `${c.label}${pending ? ` · ${pending} pending` : ''}. Click to force sync.${planLine ? `\n${planLine}` : ''}`
      }
    >
      {c.icon}
      <span>{c.label}</span>
      {pending > 0 && (
        <span className="rounded bg-warning/20 px-1 text-warning">{pending}</span>
      )}
    </button>
  );
}

function McpIndicator() {
  const { data } = useMcpInfo();
  const { open: openModal } = useModals();
  const running = !!data?.status.running;
  const active = data?.clients.filter((c) => c.active).length ?? 0;
  return (
    <button
      type="button"
      onClick={() => openModal({ kind: 'mcp' })}
      className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-xs hover:bg-bg ${
        !running ? 'text-error' : active > 0 ? 'text-success' : 'text-text-muted'
      }`}
      title={
        running
          ? `MCP server on :${data?.status.port} · ${active} active agent${active === 1 ? '' : 's'}`
          : `MCP server not running${data?.status.error ? ` — ${data.status.error}` : ''}`
      }
    >
      <Bot size={12} />
      <span>MCP</span>
      {active > 0 && <span className="rounded bg-success/20 px-1 text-success">{active}</span>}
    </button>
  );
}

function MockIndicator() {
  const { data: status } = useMockStatus();
  const { open: openModal } = useModals();
  const running = !!status?.running;
  return (
    <button
      type="button"
      onClick={() => openModal({ kind: 'mock-settings' })}
      className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-xs hover:bg-bg ${
        running ? 'text-success' : 'text-text-muted'
      }`}
      title={
        running
          ? `Mock server running on :${status?.port} · ${status?.activeMockCount ?? 0} active`
          : 'Mock server stopped — click to start'
      }
    >
      <Server size={12} />
      <span>{running ? `Mocks :${status?.port}` : 'Mocks off'}</span>
      {running && (status?.activeMockCount ?? 0) > 0 && (
        <span className="rounded bg-success/20 px-1 text-success">
          {status?.activeMockCount}
        </span>
      )}
    </button>
  );
}
