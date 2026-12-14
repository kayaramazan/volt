import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { Copy, LogOut, Monitor, Trash2, Users } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Tabs, TabsContent } from '@/components/ui/Tabs';
import {
  DangerRow,
  DangerZone,
  NavItem,
  NavList,
  PANE_DIALOG_CLASS,
  PaneHeading,
  PaneShell,
} from './PaneLayout';
import { pickSection } from '@/lib/pane-nav';
import { mcpSnippets } from '@/lib/mcp-snippets';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import {
  requestSignIn,
  useAppInfo,
  useAuthStatus,
  useDeleteWorkspace,
  useRenameWorkspace,
  useSignOut,
  useTeams,
  useWorkspaces,
} from '@/hooks/useData';
import { useSyncWorkspaceAction } from '@/hooks/useSyncWorkspaceAction';
import { useTheme, type ThemePref } from '@/stores/theme';
import { Select } from '@/components/ui/Select';
import { formatRelativeTime } from '@/lib/util';
import { voltApi } from '@/lib/volt-api';
import { toast } from '@/stores/toasts';
import { deleteWorkspaceConfirm } from '@/lib/dialog-copy';
import { writableTeams } from '@/lib/team-permissions';
import type { TeamSummary } from '@/lib/team-admin-types';
import { useUpdateActions, useUpdateStatus } from '@/hooks/useUpdate';
import { confirmDialog } from '@/stores/confirm';

interface MeResponse {
  id: string;
  email: string;
  name: string;
  teams: Array<{ id: string; name: string; role: string }>;
  devices: Array<{
    id: string;
    label: string;
    platform: 'macos' | 'windows' | 'linux';
    appVersion: string;
    lastSeenAt: string;
    current: boolean;
  }>;
}

import { NetworkSection } from '@/components/modals/NetworkSection';

// F8-07: plan section, loaded only for signed-in users.
const PlanSection = lazy(() =>
  import('@/components/plan/PlanUi').then((m) => ({ default: m.PlanSection })),
);

const SECTIONS = [
  { id: 'account', label: 'Account' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'mcp', label: 'MCP server' },
  { id: 'network', label: 'Network' },
  { id: 'updates', label: 'Updates' },
  { id: 'about', label: 'About' },
] as const;

export function SettingsModal() {
  const { current, close, open } = useModals();
  const isOpen = current.kind === 'settings';
  const { data: authStatus } = useAuthStatus();
  const { data: appInfo } = useAppInfo();
  const signOutFn = useSignOut();
  const [section, setSection] = useState<string>('account');

  // Only fetch /me when logged in
  const { data: me } = useQuery<MeResponse>({
    queryKey: ['me'],
    enabled: isOpen && (authStatus?.loggedIn ?? false),
    queryFn: async () => {
      // Backend /auth/me, called via main process — easier to expose later
      // For now we omit and just show what we have from authStatus
      return {
        id: '',
        email: authStatus?.email ?? '',
        name: authStatus?.name ?? '',
        teams: [],
        devices: [],
      } as MeResponse;
    },
  });

  async function signOut() {
    await signOutFn();
    close();
  }

  const loggedIn = authStatus?.loggedIn ?? false;
  const active = pickSection(
    section,
    SECTIONS.map((x) => x.id),
    'account',
  );

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      title="Settings"
      className={PANE_DIALOG_CLASS}
    >
      <Tabs value={active} onValueChange={setSection} orientation="vertical" className="h-full">
        <PaneShell
          nav={
            <NavList label="Settings sections">
              {SECTIONS.map((x) => (
                <NavItem key={x.id} value={x.id}>
                  {x.label}
                </NavItem>
              ))}
            </NavList>
          }
        >
          <TabsContent value={active} className="space-y-4 outline-none">
            {active === 'account' && (
              <>
                {isOpen && loggedIn && (
                  <Suspense fallback={null}>
                    <PlanSection />
                  </Suspense>
                )}
                <section>
                  <PaneHeading>Account</PaneHeading>
                  {loggedIn ? (
                    <div className="rounded-md border border-border bg-bg p-3 text-xs">
                      <p className="text-text">{authStatus?.name}</p>
                      <p className="text-text-muted">{authStatus?.email}</p>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 rounded-md border border-border bg-bg p-3 text-xs text-text-muted">
                      <span className="flex-1">
                        Not signed in. Your data is stored only on this computer. Sign in to sync it across your
                        devices and work with a team.
                      </span>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          close();
                          requestSignIn();
                        }}
                      >
                        Sign in
                      </Button>
                    </div>
                  )}
                </section>

                {(me?.devices?.length ?? 0) > 0 && (
                  <section>
                    <PaneHeading>Devices</PaneHeading>
                    <div className="space-y-1">
                      {me!.devices.map((d) => (
                        <div
                          key={d.id}
                          className="flex items-center gap-2 rounded-md border border-border bg-bg p-2 text-xs"
                        >
                          <Monitor size={13} className="text-text-muted" />
                          <div className="flex-1">
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-text">{d.label}</span>
                              {d.current && (
                                <span className="rounded bg-accent/20 px-1 text-[10px] text-accent">
                                  this device
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] text-text-muted">
                              {d.appVersion} · last seen {formatRelativeTime(d.lastSeenAt)}
                            </p>
                          </div>
                          {!d.current && (
                            <Button size="icon" variant="ghost" title="Revoke">
                              <Trash2 size={12} />
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {loggedIn && (
                  <div className="flex items-center justify-between border-t border-border pt-3">
                    <Button
                      variant="ghost"
                      size="md"
                      onClick={() => {
                        close();
                        open({ kind: 'teams' });
                      }}
                    >
                      <Users size={13} />
                      Manage teams
                    </Button>
                    <Button variant="outline" size="md" onClick={signOut}>
                      <LogOut size={13} />
                      Sign out
                    </Button>
                  </div>
                )}
              </>
            )}

            {active === 'workspace' && (
              <section>
                <PaneHeading>Workspace</PaneHeading>
                <WorkspaceSection open={isOpen} onClose={close} />
              </section>
            )}

            {active === 'appearance' && (
              <section>
                <PaneHeading>Appearance</PaneHeading>
                <ThemePicker />
              </section>
            )}

            {active === 'mcp' && (
              <section>
                <PaneHeading>MCP server</PaneHeading>
                <McpSection open={isOpen} />
              </section>
            )}

            {active === 'network' && <NetworkSection open={isOpen} />}

            {active === 'updates' && (
              <section>
                <PaneHeading>Updates</PaneHeading>
                <UpdatesSection />
              </section>
            )}

            {active === 'about' && (
              <section>
                <PaneHeading>About</PaneHeading>
                <div className="space-y-1 rounded-md border border-border bg-bg p-3 text-xs text-text-muted">
                  <p>
                    Chita version <span className="text-text">{appInfo?.version ?? '—'}</span>
                  </p>
                  <p>
                    Platform <span className="text-text">{appInfo?.platform ?? '—'}</span>
                  </p>
                  <p className="break-all">
                    Database{' '}
                    <span className="font-mono text-[10px] text-text">
                      {appInfo?.dbPath ?? '—'}
                    </span>
                  </p>
                </div>
              </section>
            )}
          </TabsContent>
        </PaneShell>
      </Tabs>
    </Dialog>
  );
}

/**
 * Status of the local MCP server (electron/core/mcp/server.ts) plus the
 * one-liner to register it with Claude Code.
 */
function McpSection({ open }: { open: boolean }) {
  const { data: status } = useQuery({
    queryKey: ['mcp-status'],
    queryFn: () => voltApi['mcp:status']({}),
    enabled: open,
  });
  const { open: openModal } = useModals();
  if (!status) return null;
  const command = mcpSnippets(status.url, status.token).claudeCode;
  const copy = () => {
    void navigator.clipboard.writeText(command).then(() => toast.success('Copied'));
  };
  return (
    <div className="space-y-2 rounded-md border border-border bg-bg p-3 text-xs text-text-muted">
      <p className="flex items-center gap-1.5">
        <span
          className={`inline-block h-1.5 w-1.5 rounded-full ${status.running ? 'bg-green-500' : 'bg-red-500'}`}
        />
        {status.running ? (
          <>
            Running at <span className="font-mono text-[11px] text-text">{status.url}</span>
          </>
        ) : (
          <span className="text-text">{status.error ?? 'Not running'}</span>
        )}
      </p>
      {status.running && (
        <div className="flex items-center gap-1">
          <code className="flex-1 truncate rounded bg-bg-elevated px-1.5 py-1 font-mono text-[10px] text-text">
            {command}
          </code>
          <Button size="icon" variant="ghost" title="Copy command" onClick={copy}>
            <Copy size={12} />
          </Button>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px]">
          AI agents can browse collections, create folders and requests, import, export and send
          requests while Chita is open. The command includes your token: keep it private.
        </p>
        <Button size="sm" variant="ghost" onClick={() => openModal({ kind: 'mcp' })}>
          Docs &amp; activity
        </Button>
      </div>
    </div>
  );
}

/**
 * Rename / delete the currently selected workspace. Postman exposes this via
 * "Workspace settings"; we keep it inside Settings so the top bar stays lean.
 */
function WorkspaceSection({ open, onClose }: { open: boolean; onClose: () => void }) {
  const workspaceId = useSelection((s) => s.workspaceId);
  const { data: workspaces } = useWorkspaces();
  const rename = useRenameWorkspace();
  const remove = useDeleteWorkspace();
  const syncAction = useSyncWorkspaceAction();
  const all = [...(workspaces?.personal ?? []), ...(workspaces?.team ?? [])];
  const current = all.find((w) => w.id === workspaceId) ?? null;
  const [name, setName] = useState('');
  const openModal = useModals((m) => m.open);
  const { data: authStatus } = useAuthStatus();
  const { data: teams } = useTeams(open && !!authStatus?.loggedIn);
  const hasWritableTeam =
    writableTeams(teams as TeamSummary[] | undefined, authStatus?.email).length > 0;

  // Re-seed the input whenever the modal opens or the selection changes.
  useEffect(() => {
    if (open) setName(current?.name ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, current?.id]);

  if (!current) {
    return (
      <div className="rounded-md border border-border bg-bg p-3 text-xs text-text-muted">
        No workspace selected.
      </div>
    );
  }

  const localOnly = !!(current as { localOnly?: boolean }).localOnly;
  // Synced personal workspaces while signed in; the server rejects anything else with 404.
  const canMove = !current.ownerTeamId && !!authStatus?.loggedIn && !localOnly;
  const trimmed = name.trim();
  const dirty = trimmed.length > 0 && trimmed !== current.name;

  async function submitRename(e: FormEvent) {
    e.preventDefault();
    if (!current || !dirty) return;
    try {
      await rename.mutateAsync({ id: current.id, name: trimmed });
    } catch {
      /* toast raised by the hook */
    }
  }

  async function confirmDelete() {
    if (!current) return;
    const synced = !localOnly && (!!current.ownerTeamId || !!authStatus?.loggedIn);
    // The copy is "question\n\ndetails": the question becomes the title.
    const [title, ...details] = deleteWorkspaceConfirm(current.name, synced).split('\n\n');
    const ok = await confirmDialog({
      title: title!,
      message: details.join('\n\n'),
      confirmLabel: 'Delete workspace',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await remove.mutateAsync(current.id);
      onClose();
    } catch {
      /* toast raised by the hook */
    }
  }

  return (
    <div>
      <div className="space-y-2 rounded-md border border-border bg-bg p-3">
        <form onSubmit={submitRename} className="flex items-end gap-2">
          <div className="flex-1">
            <label className="mb-1 block text-xs text-text-muted">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </div>
          <Button variant="primary" size="md" type="submit" disabled={!dirty || rename.isPending}>
            Rename
          </Button>
        </form>
        {localOnly && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-bg-elevated p-2">
            <p className="text-[11px] text-text-muted">
              {authStatus?.loggedIn
                ? 'On this computer only. It was made while signed out, so it does not sync.'
                : 'On this computer only. Sign in to sync it to your other devices.'}
            </p>
            {authStatus?.loggedIn && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void syncAction.run(current)}
                disabled={syncAction.isPending}
              >
                {syncAction.isPending ? 'Syncing…' : 'Sync this workspace'}
              </Button>
            )}
          </div>
        )}
        <div className="flex items-center justify-between pt-1">
          <p className="text-[11px] text-text-muted">
            {current.ownerTeamId ? 'Team workspace' : 'Personal workspace'}
          </p>
          {canMove && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                openModal({ kind: 'move-workspace', workspaceId: current.id });
              }}
              disabled={!hasWritableTeam}
              title={hasWritableTeam ? undefined : 'Join or create a team first.'}
            >
              Move to team…
            </Button>
          )}
        </div>
      </div>
      <DangerZone>
        <DangerRow
          title="Delete workspace"
          description="Delete this workspace and everything in it. You are asked to confirm."
          action={
            <Button
              variant="danger"
              size="sm"
              onClick={confirmDelete}
              disabled={remove.isPending}
              title="Delete this workspace and everything in it"
            >
              <Trash2 size={12} />
              Delete workspace
            </Button>
          }
        />
      </DangerZone>
    </div>
  );
}

function ThemePicker() {
  const { pref, setPref } = useTheme();
  return (
    <div className="rounded-md border border-border bg-bg p-3">
      <label className="mb-1 block text-xs text-text-muted">Theme</label>
      <Select
        value={pref}
        onChange={(e) => setPref(e.target.value as ThemePref)}
        options={[
          { value: 'system', label: 'System' },
          { value: 'dark', label: 'Dark' },
          { value: 'light', label: 'Light' },
        ]}
        className="w-40"
      />
    </div>
  );
}

/** Self-update from GitHub Releases: status, manual check, auto toggle. */
function UpdatesSection() {
  const { data: s } = useUpdateStatus();
  const { check, download, install, setAuto } = useUpdateActions();
  if (!s) return null;

  const line = (() => {
    switch (s.state) {
      case 'checking':
        return 'Checking for updates…';
      case 'up-to-date':
        return `Chita ${s.currentVersion} is the latest version.`;
      case 'available':
        return `Chita ${s.latestVersion} is available (you have ${s.currentVersion}).`;
      case 'downloading':
        return `Downloading ${s.latestVersion}… ${Math.round((s.progress ?? 0) * 100)}%`;
      case 'ready':
        return `Chita ${s.latestVersion} is downloaded — restart to install.`;
      case 'error':
        return s.error ?? 'Update check failed.';
      default:
        return `Version ${s.currentVersion}.`;
    }
  })();

  return (
    <div className="space-y-2 rounded-md border border-border bg-bg p-3 text-xs">
      <p className={s.state === 'error' ? 'text-error' : 'text-text'}>{line}</p>
      {s.lastCheckedAt && (
        <p className="text-[10px] text-text-muted">
          Last checked {formatRelativeTime(new Date(s.lastCheckedAt).toISOString())}
        </p>
      )}
      <label className="flex items-center gap-2 text-text-muted">
        <input
          type="checkbox"
          className="h-3 w-3 accent-accent"
          checked={s.autoUpdate}
          onChange={(e) => setAuto.mutate(e.target.checked)}
        />
        Download updates automatically and install them on restart
      </label>
      {!s.canInstall && (
        <p className="text-[10px] text-text-muted">
          In-app install needs the packaged macOS app in a writable folder (e.g. /Applications);
          otherwise updates open the release page.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => check.mutate()}
          disabled={s.state === 'checking' || s.state === 'downloading'}
        >
          Check now
        </Button>
        {s.state === 'available' && (
          <Button size="sm" onClick={() => download.mutate()}>
            {s.canInstall ? 'Download & install' : 'Open release page'}
          </Button>
        )}
        {s.state === 'ready' && (
          <Button size="sm" onClick={() => install.mutate()}>
            Restart now
          </Button>
        )}
        {s.releaseUrl && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void voltApi['app:openExternal']({ url: s.releaseUrl! })}
          >
            Release notes
          </Button>
        )}
      </div>
    </div>
  );
}
