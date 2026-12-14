import {
  Bot,
  Check,
  ChevronDown,
  Wrench,
  Puzzle,
  Zap,
  Search,
  RefreshCw,
  AlertCircle,
  WifiOff,
  Cloud,
  CloudOff,
  CloudUpload,
  Plus,
  Server,
  Settings2,
  Globe,
} from 'lucide-react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';

import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { restoreBodyPointerEvents } from '@/components/ui/Dialog';
import { requestSignIn, useAuthStatus, useEnvironments, useMockStatus, useSetActiveEnv, useActiveEnv, useSyncStatus, useWorkspaces } from '@/hooks/useData';
import { useSelection } from '@/stores/selection';
import { GLOBALS_TARGET, NEW_ENV_TARGET } from '@/lib/tabs';
import { useModals } from '@/stores/modals';
import { voltApi } from '@/lib/volt-api';
import { cn } from '@/lib/util';
import { useMacTrafficLights } from '@/hooks/useMacTrafficLights';
import { useMcpInfo } from '@/components/modals/McpModal';
import { lazy, Suspense } from 'react';
import { readOnlyCause } from '@/lib/readonly';
import { planStatusOf, syncTooltipPlanLine } from '@/lib/plan';
import { NotificationsBell } from '@/components/collab/CollabBar';
import { useSyncWorkspaceAction } from '@/hooks/useSyncWorkspaceAction';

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
 *   ⚡ Chita logo
 *   Workspace dropdown
 *   Environment dropdown
 *   Sync status indicator (animated when syncing)
 *   ⌘K command palette opener
 *   User menu (account, settings, sign out)
 */
export function TopBar() {
  const { data: workspaces } = useWorkspaces();
  const { workspaceId, setWorkspaceId } = useSelection();
  const { data: environments } = useEnvironments(workspaceId);
  const { data: activeEnv } = useActiveEnv(workspaceId);
  const setActiveEnvM = useSetActiveEnv();
  const { data: syncStatus } = useSyncStatus();
  const { data: authStatus } = useAuthStatus();
  const { open: openModal } = useModals();

  // Build workspace options — flat list of personal + team
  const signedIn = !!authStatus?.loggedIn;
  const workspaceOptions = [
    ...(workspaces?.personal ?? []).map((w) => ({
      value: w.id,
      // Signed in, a workspace made while signed out does not sync: say so.
      label: signedIn && (w as { localOnly?: boolean }).localOnly ? `${w.name} · This computer` : w.name,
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
  const activeWorkspaceLabel = workspaceOptions.find((o) => o.value === workspaceId)?.label;
  const trafficLights = useMacTrafficLights();

  return (
    <header
      className={cn(
        'titlebar flex h-10 items-center justify-between gap-2 border-b border-border bg-bg-elevated px-3',
        // Room for the macOS window buttons (they hide in full screen).
        trafficLights && 'pl-[78px]',
      )}
    >
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1.5">
          <Zap size={14} className="text-accent" />
          <span className="text-13 font-semibold tracking-tight text-text">Chita</span>
        </div>

        <div className="h-4 w-px bg-border" />

        {workspaceOptions.length > 0 ? (
          <Select
            value={workspaceId ?? ''}
            onChange={(e) => setWorkspaceId(e.target.value)}
            options={workspaceOptions}
            className="w-56 max-w-[24vw]"
            title={activeWorkspaceLabel}
            aria-label="Workspace"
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
          aria-label="New workspace"
        >
          <Plus size={13} />
        </Button>

        <EnvironmentMenu
          options={envOptions}
          value={activeEnv?.environmentId ?? ''}
          disabled={!workspaceId}
          onChange={(environmentId) =>
            setActiveEnvM.mutate({ workspaceId: workspaceId!, environmentId: environmentId || null })
          }
          onManage={() =>
            useSelection.getState().openEnvironmentsTab({ environmentId: activeEnv?.environmentId ?? null })
          }
          onGlobals={() => useSelection.getState().openEnvironmentsTab({ environmentId: GLOBALS_TARGET })}
          onNew={() => useSelection.getState().openEnvironmentsTab({ environmentId: NEW_ENV_TARGET })}
        />
      </div>

      <div className="flex items-center gap-2">
        {/* View-only pending changes replace the "Synced" pill; real errors still show. */}
        {!(authStatus?.loggedIn && lockedPending > 0 && syncStatus?.state === 'synced') && (
          <SyncIndicator
            status={syncStatus}
            loggedIn={authStatus?.loggedIn ?? false}
            planLine={refusedCount > 0 ? syncTooltipPlanLine(refusedCount) : null}
            localWorkspace={
              signedIn
                ? ((workspaces?.personal ?? []).find((w) => w.id === workspaceId && (w as { localOnly?: boolean }).localOnly) ?? null)
                : null
            }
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
        <ToolsMenu />
        <NotificationsBell />

        <Button
          size="sm"
          variant="ghost"
          onClick={() => openModal({ kind: 'command-palette' })}
          title="Open command palette (⌘K)"
          aria-label="Open command palette"
        >
          <Search size={13} />
          <span className="text-xs text-text-muted">⌘K</span>
        </Button>

        <Button
          size="sm"
          variant="ghost"
          onClick={() => openModal({ kind: 'settings' })}
          title="Settings"
          aria-label="Settings"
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
  localWorkspace = null,
}: {
  status: { state?: string; pendingChanges?: number } | undefined;
  loggedIn: boolean;
  /** F8-03: permanent tooltip line for rows kept on this device (never turns red). */
  planLine?: string | null;
  /** Signed in, and the open workspace was made while signed out (it does not sync). */
  localWorkspace?: { id: string; name: string } | null;
}) {
  const { workspaceId } = useSelection();
  const { open: openModal } = useModals();
  const syncAction = useSyncWorkspaceAction();

  if (loggedIn && localWorkspace) {
    return (
      <button
        type="button"
        onClick={() => void syncAction.run(localWorkspace)}
        disabled={syncAction.isPending}
        className="flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-xs font-medium text-accent hover:bg-accent/20 disabled:opacity-60"
        title="This workspace was made while signed out and stays on this computer. Sync it to your account to see it on your other devices."
      >
        <CloudUpload size={12} />
        <span>{syncAction.isPending ? 'Syncing…' : 'Sync this workspace'}</span>
      </button>
    );
  }

  if (!loggedIn) {
    // Offline by choice: invite a sign-in (sync across devices, teams) without nagging.
    return (
      <button
        type="button"
        onClick={requestSignIn}
        className="flex items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-xs font-medium text-accent hover:bg-accent/20"
        title="Working offline: data stays on this machine. Sign in to sync it across devices and share it with a team."
      >
        <Cloud size={12} />
        <span>Sign in to sync</span>
      </button>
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

const MENU_CONTENT =
  'volt-select-content z-[60] min-w-[180px] rounded-lg border border-border bg-bg-elevated p-1 text-13 shadow-xl shadow-black/20';
const MENU_ITEM =
  'relative flex cursor-pointer select-none items-center gap-2 rounded-md py-1.5 pl-7 pr-3 text-text outline-none data-[highlighted]:bg-accent/15 data-[disabled]:pointer-events-none data-[disabled]:opacity-50';

/**
 * Environment picker with the two environment actions as footer items, so the
 * bar needs no separate icon buttons. Radix menu: arrow keys, typeahead, Esc.
 */
function EnvironmentMenu({
  options,
  value,
  disabled,
  onChange,
  onManage,
  onGlobals,
  onNew,
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
  onManage: () => void;
  onGlobals: () => void;
  onNew: () => void;
}) {
  const label = options.find((o) => o.value === value)?.label ?? 'No environment';
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        disabled={disabled}
        title={`Environment: ${label}`}
        aria-label="Environment"
        className="group inline-flex h-8 w-44 items-center justify-between gap-1.5 rounded-md border border-border bg-bg-elevated pl-2.5 pr-2 text-left text-13 text-text outline-none transition-colors hover:border-text-muted/40 focus-visible:border-accent focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50 data-[state=open]:border-accent data-[state=open]:ring-1 data-[state=open]:ring-accent"
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronDown
          size={14}
          className="flex-shrink-0 text-text-muted transition-transform duration-150 group-data-[state=open]:rotate-180"
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} collisionPadding={8} onCloseAutoFocus={() => setTimeout(restoreBodyPointerEvents, 0)} className={cn(MENU_CONTENT, 'min-w-[var(--radix-dropdown-menu-trigger-width)]')}>
          <div className="max-h-64 overflow-y-auto">
            <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
              {options.map((o) => (
                <DropdownMenu.RadioItem key={o.value || 'none'} value={o.value} className={cn(MENU_ITEM, 'data-[state=checked]:font-medium')}>
                  <DropdownMenu.ItemIndicator className="absolute left-2 inline-flex items-center text-accent">
                    <Check size={13} strokeWidth={2.5} />
                  </DropdownMenu.ItemIndicator>
                  <span className="truncate">{o.label}</span>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item onSelect={onNew} className={MENU_ITEM}>
            <Plus size={13} className="absolute left-2 text-text-muted" />
            New environment…
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onManage} className={MENU_ITEM}>
            <Settings2 size={13} className="absolute left-2 text-text-muted" />
            Manage environments…
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onGlobals} className={MENU_ITEM}>
            <Globe size={13} className="absolute left-2 text-text-muted" />
            Globals…
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Tools menu: MCP (with its live status colour and agent count) and Plugins. */
function ToolsMenu() {
  const { data } = useMcpInfo();
  const { open: openModal } = useModals();
  const running = !!data?.status.running;
  const active = data?.clients.filter((c) => c.active).length ?? 0;
  const mcpTitle = running
    ? `MCP server on :${data?.status.port} · ${active} active agent${active === 1 ? '' : 's'}`
    : `MCP server not running${data?.status.error ? ` — ${data.status.error}` : ''}`;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        title={`Tools · ${mcpTitle}`}
        aria-label="Tools"
        className={`flex items-center gap-1.5 rounded px-1.5 py-1 text-xs outline-none hover:bg-bg focus-visible:ring-1 focus-visible:ring-accent data-[state=open]:bg-bg ${
          !running ? 'text-error' : active > 0 ? 'text-success' : 'text-text-muted'
        }`}
      >
        <Wrench size={12} />
        <span>Tools</span>
        {active > 0 && <span className="rounded bg-success/20 px-1 text-success">{active}</span>}
        <ChevronDown size={11} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} collisionPadding={8} onCloseAutoFocus={() => setTimeout(restoreBodyPointerEvents, 0)} className={MENU_CONTENT}>
          <DropdownMenu.Item onSelect={() => openModal({ kind: 'mcp' })} title={mcpTitle} className={MENU_ITEM}>
            <Bot size={13} className={cn('absolute left-2', !running ? 'text-error' : active > 0 ? 'text-success' : 'text-text-muted')} />
            <span className="flex-1">MCP</span>
            {active > 0 && <span className="rounded bg-success/20 px-1 text-xs text-success">{active}</span>}
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => openModal({ kind: 'plugins' })} className={MENU_ITEM}>
            <Puzzle size={13} className="absolute left-2 text-text-muted" />
            Plugins
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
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
