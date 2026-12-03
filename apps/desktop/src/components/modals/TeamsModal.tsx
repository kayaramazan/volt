import { lazy, Suspense, useRef, useState, type FormEvent } from 'react';
import { Plus, Mail, Check, Copy, History, Loader2 } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { useModals } from '@/stores/modals';
import {
  useAcceptInvite,
  useAuthStatus,
  useCreateTeam,
  useSyncStatus,
  useTeamAdmin,
  useTeamAuditLog,
  useTeamBilling,
  useTeams,
} from '@/hooks/useData';
import { cn } from '@/lib/util';
import { inviteErrorMessage } from '@/lib/invite-errors';
import { Select } from '@/components/ui/Select';
import { toast } from '@/stores/toasts';
import { inviteResultView, inviteSendError, isValidEmail, type InviteResultView } from '@/lib/auth-flow';
import { viewerRole } from '@/lib/team-permissions';
import type { InviteResult } from '@/lib/team-admin-types';
import {
  companyErrorText,
  COMPANY_ERRORS,
  limitAction,
  limitErrorText,
  parseVoltError,
  planStatusOf,
  type PlanEntry,
} from '@/lib/plan';

// F2-01/02: member panel lives in its own lazy chunk.
const TeamMembersPanel = lazy(() => import('./TeamMembersPanel'));
// F8-07: plan line and limit boxes (lazy plan module).
const TeamsPlanLine = lazy(() => import('@/components/plan/PlanUi').then((m) => ({ default: m.TeamsPlanLine })));
const LimitErrorBox = lazy(() => import('@/components/plan/PlanUi').then((m) => ({ default: m.LimitErrorBox })));

/** A refused action with its plan action (A2 "Hit"). */
type LimitBox = { text: string; action: PlanEntry | null };

type TeamRow = {
  id: string;
  name: string;
  members?: Array<{ userId: string; role: string; user: { email: string; name: string } }>;
  role?: string;
  _count?: { members: number };
};

/** "Owner" / "Editor" / "Viewer" for the signed-in user, from the team's member list. */
function roleLabel(t: TeamRow, email: string | null | undefined): string | null {
  const mine = email ? t.members?.find((m) => m.user.email.toLowerCase() === email.toLowerCase()) : undefined;
  const role = mine?.role ?? t.role;
  return role ? role.charAt(0).toUpperCase() + role.slice(1).toLowerCase() : null;
}

export function TeamsModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'teams';
  const { data: authStatus } = useAuthStatus();
  const loggedIn = authStatus?.loggedIn ?? false;

  const { data: teams } = useTeams(isOpen && loggedIn);
  const create = useCreateTeam();
  const teamAdmin = useTeamAdmin();
  const accept = useAcceptInvite();

  const [newTeamName, setNewTeamName] = useState('');
  const [inviteEmail, setInviteEmail] = useState<Record<string, string>>({});
  const [inviteRole, setInviteRole] = useState<Record<string, 'EDITOR' | 'VIEWER'>>({});
  const [inviteResult, setInviteResult] = useState<Record<string, InviteResultView>>({});
  const [inviteError, setInviteError] = useState<Record<string, string>>({});
  const [acceptCode, setAcceptCode] = useState('');
  const [acceptResult, setAcceptResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createLimit, setCreateLimit] = useState<LimitBox | null>(null);
  const [inviteLimit, setInviteLimit] = useState<Record<string, LimitBox | null>>({});
  const { data: syncStatus } = useSyncStatus();
  const account = planStatusOf(syncStatus)?.account ?? null;
  const company = account?.company;
  const canCreateTeam = !company || company.role !== 'MEMBER';
  const acceptInputRef = useRef<HTMLInputElement>(null);

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setCreateLimit(null);
    const name = newTeamName.trim();
    if (!name) return;
    try {
      await create.mutateAsync({ name });
      setNewTeamName('');
    } catch (err) {
      const e = parseVoltError(err);
      if (e.code === 'PLAN_LIMIT_EXCEEDED') {
        setCreateLimit({
          text: limitErrorText(e.details, e.message, 'company'),
          action: limitAction(e.details?.limit, account, 'company'),
        });
      } else if (companyErrorText(e)) {
        setError(companyErrorText(e)!);
      } else {
        setError(e.message || (err instanceof Error ? err.message : String(err)));
      }
    }
  }

  async function submitInvite(teamId: string) {
    setError(null);
    const email = (inviteEmail[teamId] ?? '').trim();
    if (!email) return;
    if (!isValidEmail(email)) {
      setInviteError((prev) => ({ ...prev, [teamId]: 'Enter a valid email address.' }));
      return;
    }
    setInviteError((prev) => ({ ...prev, [teamId]: '' }));
    setInviteLimit((prev) => ({ ...prev, [teamId]: null }));
    try {
      const result = (await teamAdmin.mutateAsync({
        op: 'invite',
        teamId,
        email,
        role: inviteRole[teamId] ?? 'EDITOR',
      })) as InviteResult;
      setInviteResult((prev) => ({ ...prev, [teamId]: inviteResultView(email, result) }));
      setInviteEmail((prev) => ({ ...prev, [teamId]: '' }));
    } catch (err) {
      const e = parseVoltError(err);
      if (e.code === 'PLAN_LIMIT_EXCEEDED') {
        setInviteLimit((prev) => ({
          ...prev,
          [teamId]: {
            text: limitErrorText(e.details, e.message, 'company'),
            action: limitAction(e.details?.limit, account, 'company'),
          },
        }));
        return;
      }
      const text = companyErrorText(e) ?? inviteSendError(e.code ?? undefined, e.message);
      setInviteError((prev) => ({ ...prev, [teamId]: text }));
    }
  }

  async function submitAccept(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setAcceptResult(null);
    const code = acceptCode.trim();
    if (!code) return;
    try {
      const joined = (await accept.mutateAsync({ code })) as { team?: { name?: string }; name?: string } | null;
      const teamName = joined?.team?.name ?? joined?.name;
      setAcceptResult(teamName ? `Joined ${teamName}.` : 'Joined team.');
      setAcceptCode('');
    } catch (err) {
      // Keep the pasted code so it can be fixed without re-pasting.
      const e = parseVoltError(err);
      setError(
        e.code === 'ALREADY_IN_COMPANY' ? companyErrorText(e)! : inviteErrorMessage(err),
      );
      acceptInputRef.current?.focus();
    }
  }

  if (!loggedIn) {
    return (
      <Dialog open={isOpen} onOpenChange={(v) => !v && close()} title="Teams" className="max-w-md">
        <p className="text-xs text-text-muted">
          Sign in to create or manage teams. Teams are stored on the backend and let you share
          workspaces with collaborators.
        </p>
      </Dialog>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(v) => !v && close()} title="Teams" className="max-w-3xl">
      <div className="space-y-5">
        <Suspense fallback={null}>
          <TeamsPlanLine
            ownsLegacyTeam={!company && ((teams as TeamRow[] | undefined) ?? []).some((t) => viewerRole(t, authStatus?.email) === 'OWNER')}
          />
        </Suspense>
        {error && (
          <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">
            {error}
          </div>
        )}

        {/* Create */}
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
            Create a team
          </h3>
          {canCreateTeam ? (
            <>
              <form onSubmit={submitCreate} className="flex gap-2">
                <Input
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  placeholder="Team name (e.g. Acme Backend)"
                  className="flex-1"
                />
                <Button type="submit" variant="primary" disabled={create.isPending || !newTeamName.trim()}>
                  <Plus size={12} />
                  Create
                </Button>
              </form>
              {account && !company && (
                <p className="mt-1 text-[11px] text-text-muted">
                  Creating a team also creates a company with this name. You become its owner and a 7-day trial
                  starts.
                </p>
              )}
              {createLimit && (
                <div className="mt-2">
                  <Suspense fallback={null}>
                    <LimitErrorBox text={createLimit.text} action={createLimit.action} />
                  </Suspense>
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-text-muted">{COMPANY_ERRORS.COMPANY_ROLE}</p>
          )}
        </section>

        {/* Existing teams */}
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
            Your teams
          </h3>
          {!teams || (teams as TeamRow[]).length === 0 ? (
            <p className="text-xs text-text-muted">You're not part of any team yet.</p>
          ) : (
            <ul className="space-y-2">
              {(teams as TeamRow[]).map((t) => (
                <li key={t.id} className="rounded-md border border-border bg-bg p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <div>
                      <div className="text-13 font-medium text-text">
                        {t.name}
                        {roleLabel(t, authStatus?.email) && (
                          <span className="ml-2 text-[11px] font-normal text-text-muted">
                            {roleLabel(t, authStatus?.email)}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-text-muted">
                        {(t._count?.members ?? t.members?.length ?? 0)} member
                        {((t._count?.members ?? t.members?.length ?? 0) === 1) ? '' : 's'}
                      </div>
                    </div>
                  </div>

                  {viewerRole(t, authStatus?.email) === 'OWNER' && (
                    <>
                      <div className="flex gap-2">
                        <Input
                          value={inviteEmail[t.id] ?? ''}
                          onChange={(e) => setInviteEmail((prev) => ({ ...prev, [t.id]: e.target.value }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void submitInvite(t.id);
                            }
                          }}
                          type="email"
                          placeholder="Invite by email"
                          className="flex-1"
                        />
                        <Select
                          value={inviteRole[t.id] ?? 'EDITOR'}
                          onChange={(e) =>
                            setInviteRole((prev) => ({ ...prev, [t.id]: e.target.value as 'EDITOR' | 'VIEWER' }))
                          }
                          options={[
                            { value: 'EDITOR', label: 'Editor' },
                            { value: 'VIEWER', label: 'Viewer' },
                          ]}
                          aria-label="Invite role"
                          className="w-24"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => submitInvite(t.id)}
                          disabled={teamAdmin.isPending || !(inviteEmail[t.id] ?? '').trim()}
                        >
                          <Mail size={12} />
                          Invite
                        </Button>
                      </div>
                      {inviteError[t.id] && <p className="mt-1 text-[11px] text-error">{inviteError[t.id]}</p>}
                      {inviteLimit[t.id] && (
                        <div className="mt-2">
                          <Suspense fallback={null}>
                            <LimitErrorBox text={inviteLimit[t.id]!.text} action={inviteLimit[t.id]!.action} />
                          </Suspense>
                        </div>
                      )}
                      {inviteResult[t.id] && <InviteResultBox view={inviteResult[t.id]!} />}
                    </>
                  )}

                  <Suspense fallback={null}>
                    <TeamMembersPanel team={t} email={authStatus?.email} />
                  </Suspense>

                  {/* F8: plan and billing live on the web; usage stays here. */}
                  <TeamUsage teamId={t.id} />
                  <TeamAuditLogPanel teamId={t.id} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Accept invite */}
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
            Join a team
          </h3>
          <form onSubmit={submitAccept} className="flex gap-2">
            <Input
              ref={acceptInputRef}
              value={acceptCode}
              onChange={(e) => {
                setAcceptCode(e.target.value);
                setError(null);
              }}
              placeholder="Paste invite code"
              className="flex-1"
            />
            <Button type="submit" variant="ghost" disabled={accept.isPending || !acceptCode.trim()}>
              <Check size={12} />
              Join
            </Button>
          </form>
          {acceptResult && (
            <p className="mt-2 text-[11px] text-success">{acceptResult}</p>
          )}
        </section>
      </div>
    </Dialog>
  );
}

function InviteResultBox({ view }: { view: InviteResultView }) {
  return (
    <div className="mt-2 space-y-1.5">
      {view.kind === 'sent' ? (
        <p className="text-[11px] text-success">{view.text}</p>
      ) : (
        <div className="flex items-center gap-2 rounded border border-border bg-bg-elevated px-2 py-1.5 text-[11px] text-text-muted">
          <span className="flex-1">{view.text}</span>
          {view.link && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void navigator.clipboard.writeText(view.link!);
                toast.success('Invite link copied.');
              }}
            >
              <Copy size={11} />
              Copy invite link
            </Button>
          )}
        </div>
      )}
      {view.code && (
        <div className="flex items-center gap-2 rounded border border-border bg-bg-elevated px-2 py-1.5 text-[11px]">
          <span className="text-text-muted">Invite code:</span>
          <code className="flex-1 font-mono text-text">{view.code}</code>
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(view.code!)}
            className="rounded p-1 text-text-muted hover:bg-bg hover:text-text"
            title="Copy"
          >
            <Copy size={11} />
          </button>
        </div>
      )}
      <p className="text-[11px] text-text-muted">Only the invited email address can use this code.</p>
    </div>
  );
}

interface TeamUsageStatus {
  usage?: {
    members: number;
    pendingInvites: number;
    maxMembers: number;
    workspaces: number;
    maxWorkspaces: number;
  };
}

/** Seats and workspaces in use (existing UsageIndicator); billing moved to the web (F8-07). */
function TeamUsage({ teamId }: { teamId: string }) {
  const { data } = useTeamBilling(teamId);
  const u = (data as TeamUsageStatus | undefined)?.usage;
  if (!u) return null;
  return (
    <div className="mt-3 flex items-center gap-3 text-[11px] text-text-muted">
      <UsageIndicator
        label="Members"
        used={u.members + u.pendingInvites}
        limit={u.maxMembers}
        tooltip={`${u.members} joined · ${u.pendingInvites} pending invite${u.pendingInvites === 1 ? '' : 's'}`}
      />
      <UsageIndicator label="Workspaces" used={u.workspaces} limit={u.maxWorkspaces} />
    </div>
  );
}

interface AuditEntry {
  id: string;
  action: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
  actor: { id: string; name: string; email: string } | null;
}

function TeamAuditLogPanel({ teamId }: { teamId: string }) {
  const [expanded, setExpanded] = useState(false);
  const { data, isLoading, error } = useTeamAuditLog(expanded ? teamId : null);

  return (
    <div className="mt-2 rounded border border-border bg-bg-elevated">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted hover:bg-bg"
      >
        <History size={11} />
        Audit log
        <span className="ml-auto text-[10px] text-text-muted">{expanded ? 'Hide' : 'Show'}</span>
      </button>
      {expanded && (
        <div className="border-t border-border p-2">
          {isLoading && (
            <div className="flex items-center gap-2 text-[11px] text-text-muted">
              <Loader2 size={11} className="animate-spin" /> Loading…
            </div>
          )}
          {error && (
            <p className="text-[11px] text-error">{(error as Error).message}</p>
          )}
          {data && (
            <AuditList entries={(data as { entries: AuditEntry[] }).entries} />
          )}
        </div>
      )}
    </div>
  );
}

function AuditList({ entries }: { entries: AuditEntry[] }) {
  if (!entries || entries.length === 0) {
    return <p className="text-[11px] text-text-muted">No activity yet.</p>;
  }
  return (
    <ul className="space-y-1.5">
      {entries.map((e) => (
        <li key={e.id} className="grid grid-cols-[6rem_1fr_auto] gap-2 text-[11px]">
          <span className="font-mono text-text-muted">{new Date(e.createdAt).toLocaleString()}</span>
          <span className="text-text">
            <span className="mr-1 font-mono text-[10px] uppercase text-accent">{e.action}</span>
            {e.actor ? (
              <span className="text-text-muted">by {e.actor.name}</span>
            ) : (
              <span className="text-text-muted">by Stripe</span>
            )}
            {renderMetadata(e.metadata)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function UsageIndicator({
  label,
  used,
  limit,
  tooltip,
}: {
  label: string;
  used: number;
  limit: number;
  tooltip?: string;
}) {
  const atLimit = used >= limit;
  const nearLimit = !atLimit && used >= limit - 1;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono',
        atLimit ? 'bg-error/15 text-error' : nearLimit ? 'bg-warning/15 text-warning' : 'bg-bg text-text-muted',
      )}
      title={tooltip}
    >
      <span className="uppercase tracking-wide">{label}</span>
      <span className="text-text">{used}/{limit}</span>
    </span>
  );
}

function renderMetadata(meta?: Record<string, unknown>): string {
  if (!meta) return '';
  // Skip empty objects and noisy session ids.
  const keys = Object.keys(meta).filter((k) => k !== 'sessionId' && k !== 'subscriptionId');
  if (keys.length === 0) return '';
  const parts = keys.map((k) => {
    const v = meta[k];
    return `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`;
  });
  return ` · ${parts.join(', ')}`;
}
