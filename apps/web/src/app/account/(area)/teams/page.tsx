'use client';

import { useState, type FormEvent } from 'react';
import { useAccount } from '@/components/account/AccountShell';
import { ConfirmDialog, Modal } from '@/components/account/Dialog';
import { Badge, Denied, ErrorText, LoadError, Loading, PageHeader } from '@/components/account/ui';
import { api, isApiError } from '@/lib/account/api';
import type { CompanyRef, MemberRow, PlanLimitDetails, TeamRole, TeamRow } from '@/lib/account/types';
import { useLoad, usePaged } from '@/lib/account/useLoad';
import { canDeleteTeam, errorMessage, permissions, planLimitText, roleName } from '@/lib/account/view';

export default function TeamsPage() {
  const { account } = useAccount();
  if (!account.company) return <Denied />;
  return <Teams company={account.company} />;
}

function Teams({ company }: { company: CompanyRef }) {
  const { notify } = useAccount();
  const perms = permissions(company.role);
  const teams = useLoad(() => api.teams(company.id), company.id);
  const [creating, setCreating] = useState(false);
  const [managing, setManaging] = useState<TeamRow | null>(null);
  const [deleting, setDeleting] = useState<TeamRow | null>(null);

  if (teams.denied) return <Denied />;
  const list = teams.data?.teams ?? [];
  const max = teams.data?.max ?? null;
  const atCap = max !== null && list.length >= max;

  const subtitle = !teams.data
    ? 'Each team has its own workspaces and members.'
    : perms.seeUsage
      ? `${max === null ? `${list.length} teams` : `${list.length} of ${max} teams`}. Each team has its own workspaces and members.`
      : 'The teams you belong to.';

  return (
    <>
      <PageHeader
        title="Teams"
        subtitle={subtitle}
        actions={
          perms.createTeam && (
            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                className="btn-account"
                disabled={atCap}
                aria-describedby={atCap ? 'teams-cap' : undefined}
                onClick={() => setCreating(true)}
              >
                New team
              </button>
              {atCap && (
                <span id="teams-cap" className="text-[13px] text-text-muted">
                  Your plan allows {max} teams.
                </span>
              )}
            </div>
          )
        }
      />
      {creating && (
        <NewTeamForm
          company={company}
          onCancel={() => setCreating(false)}
          onCreated={(name) => {
            setCreating(false);
            notify(`Team ${name} created.`);
            void teams.reload();
          }}
        />
      )}
      {teams.error ? (
        <LoadError message={teams.error} onRetry={() => void teams.reload()} />
      ) : !teams.data ? (
        <Loading />
      ) : list.length === 0 ? (
        <p className="text-text-muted">
          {perms.createTeam ? 'No teams yet. Create your first team.' : "You're not in a team yet. Ask a company admin to add you."}
        </p>
      ) : (
        <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))]">
          {list.map((t) => (
            <section key={t.id} aria-labelledby={`team-${t.id}`} className="flex flex-col gap-4 rounded-xl border border-border bg-bg-elevated p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 id={`team-${t.id}`} className="text-[19px] font-semibold">
                  {t.name}
                </h2>
                <div className="flex gap-2">
                  {perms.manageTeamMembers ? (
                    <button type="button" className="btn-row" aria-label={`Manage ${t.name}`} onClick={() => setManaging(t)}>
                      Manage
                    </button>
                  ) : (
                    canDeleteTeam(company.role, t.myRole) && (
                      <button type="button" className="btn-row text-error-soft" aria-label={`Delete ${t.name}`} onClick={() => setDeleting(t)}>
                        Delete
                      </button>
                    )
                  )}
                </div>
              </div>
              <div className="flex gap-8">
                <div>
                  <div className="text-[22px] font-bold">{t.memberCount}</div>
                  <div className="text-[13px] text-text-muted">{t.memberCount === 1 ? 'member' : 'members'}</div>
                </div>
                <div>
                  <div className="text-[22px] font-bold">{t.workspaceCount}</div>
                  <div className="text-[13px] text-text-muted">{t.workspaceCount === 1 ? 'workspace' : 'workspaces'}</div>
                </div>
              </div>
              <div className="text-[14px] text-text-muted">{t.myRole ? `Your role: ${roleName(t.myRole)}` : "You're not in this team."}</div>
            </section>
          ))}
        </div>
      )}
      <p className="text-[14px] text-text-muted">
        Company owners and admins can open every team. Members see only the teams they belong to. Workspaces are created and edited in
        the Chita app.
      </p>

      {managing && (
        <TeamManager
          company={company}
          team={managing}
          onClose={() => setManaging(null)}
          onChanged={() => void teams.reload()}
          onRenamed={(name) => setManaging((t) => (t ? { ...t, name } : t))}
          onDelete={() => {
            setDeleting(managing);
            setManaging(null);
          }}
        />
      )}
      {deleting && (
        <DeleteTeamDialog
          company={company}
          team={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            notify(`Team ${deleting.name} deleted.`);
            void teams.reload();
          }}
        />
      )}
    </>
  );
}

function NewTeamForm({ company, onCancel, onCreated }: { company: CompanyRef; onCancel: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const t = await api.createTeam(company.id, name.trim());
      onCreated(t.name);
    } catch (err) {
      setError(isApiError(err, 'PLAN_LIMIT_EXCEEDED') ? planLimitText(err.details as PlanLimitDetails) : errorMessage(err, 'team'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-bg-elevated p-5">
      <div className="flex flex-[1_1_260px] flex-col gap-1.5">
        <label htmlFor="team-name" className="text-[14px] font-medium">
          Team name
        </label>
        <input
          id="team-name"
          required
          maxLength={120}
          autoFocus
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? 'team-name-error' : undefined}
        />
      </div>
      <button type="button" className="btn-ghost" onClick={onCancel}>
        Cancel
      </button>
      <button type="submit" className="btn-account" disabled={busy || !name.trim()}>
        {busy ? 'Creating…' : 'Create team'}
      </button>
      <div className="w-full">
        <ErrorText id="team-name-error">{error}</ErrorText>
      </div>
    </form>
  );
}

function DeleteTeamDialog({ company, team, onClose, onDeleted }: { company: CompanyRef; team: TeamRow; onClose: () => void; onDeleted: () => void }) {
  return (
    <ConfirmDialog
      title={`Delete the team ${team.name}?`}
      body={`Its ${team.workspaceCount} ${team.workspaceCount === 1 ? 'workspace is' : 'workspaces are'} removed for every member after 30 days. Copies on members' devices stay where they are.`}
      confirmLabel="Delete team"
      destructive
      errorContext="team"
      onClose={onClose}
      onConfirm={async () => {
        await api.deleteTeam(company.id, team.id);
        onDeleted();
      }}
    />
  );
}

/** Owners and admins: team metadata (members, workspace names), never content. Loads when opened. */
function TeamManager({
  company,
  team,
  onClose,
  onChanged,
  onRenamed,
  onDelete,
}: {
  company: CompanyRef;
  team: TeamRow;
  onClose: () => void;
  onChanged: () => void;
  /** Keeps the dialog title, toasts and the delete dialog on the new name. */
  onRenamed: (name: string) => void;
  onDelete: () => void;
}) {
  const { account, notify } = useAccount();
  const detail = useLoad(() => api.team(company.id, team.id), team.id);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState(team.name);
  const d = detail.data;

  async function remove(userId: string, who: string) {
    setBusy(userId);
    setError(null);
    try {
      await api.removeTeamMember(company.id, team.id, userId);
      detail.setData((prev) => (prev ? { ...prev, members: prev.members.filter((m) => m.user.id !== userId) } : prev));
      notify(`${who} was removed from ${team.name}.`);
      onChanged();
    } catch (e) {
      setError(errorMessage(e, 'team'));
    } finally {
      setBusy(null);
    }
  }

  async function rename(e: FormEvent) {
    e.preventDefault();
    setBusy('rename');
    setError(null);
    try {
      const next = name.trim();
      await api.renameTeam(company.id, team.id, next);
      onRenamed(next);
      notify(`Team renamed to ${next}.`);
      onChanged();
    } catch (err) {
      setError(errorMessage(err, 'team'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal title={team.name} onClose={onClose}>
      {detail.error ? (
        <LoadError message={detail.error} onRetry={() => void detail.reload()} />
      ) : !d ? (
        <Loading />
      ) : (
        <>
          <form onSubmit={rename} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-[1_1_220px] flex-col gap-1.5">
              <label htmlFor="rename-team" className="text-[14px] font-medium">
                Team name
              </label>
              <input id="rename-team" required maxLength={120} className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <button type="submit" className="btn-ghost" disabled={busy === 'rename' || !name.trim() || name.trim() === team.name}>
              Rename
            </button>
          </form>

          <section aria-labelledby="team-members-h" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <h3 id="team-members-h" className="font-semibold">
                Members
              </h3>
              {!adding && (
                <button type="button" className="btn-row" onClick={() => setAdding(true)}>
                  Add member
                </button>
              )}
            </div>
            {adding && (
              <AddTeamMember
                company={company}
                teamId={team.id}
                existing={d.members.map((m) => m.user.id)}
                onCancel={() => setAdding(false)}
                onAdded={(who) => {
                  setAdding(false);
                  notify(`${who} was added to ${team.name}.`);
                  void detail.reload();
                  onChanged();
                }}
              />
            )}
            <ul>
              {d.members.map((m) => (
                <li key={m.user.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-2.5">
                  <div className="min-w-0">
                    <div className="font-medium">
                      {m.user.name}
                      {m.user.id === account.user.id && <span className="text-text-muted"> (you)</span>}
                    </div>
                    <div className="break-all text-[13px] text-text-muted">{m.user.email}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone="muted">{roleName(m.role)}</Badge>
                    <button
                      type="button"
                      className="btn-row text-error-soft"
                      aria-label={`Remove ${m.user.name} from ${team.name}`}
                      disabled={busy === m.user.id}
                      onClick={() => void remove(m.user.id, m.user.name)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="team-ws-h" className="flex flex-col gap-2">
            <h3 id="team-ws-h" className="font-semibold">
              Workspaces
            </h3>
            {d.workspaces.length === 0 ? (
              <p className="text-text-muted">No workspaces yet. Create them in the Chita app.</p>
            ) : (
              <ul className="text-text-soft">
                {d.workspaces.map((w) => (
                  <li key={w.id} className="border-t border-border py-2">
                    {w.name}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <ErrorText>{error}</ErrorText>

          {canDeleteTeam(company.role, team.myRole) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-border p-4">
              <span className="text-text-muted">Delete this team and its workspaces.</span>
              <button type="button" className="btn-danger" onClick={onDelete}>
                Delete team
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/** Company members only (no new guests); the people list loads when this form opens. */
function AddTeamMember({
  company,
  teamId,
  existing,
  onCancel,
  onAdded,
}: {
  company: CompanyRef;
  teamId: string;
  existing: string[];
  onCancel: () => void;
  onAdded: (name: string) => void;
}) {
  const people = usePaged<MemberRow>(
    (cursor) => api.members(company.id, cursor).then((r) => ({ items: r.members, nextCursor: r.nextCursor })),
    company.id,
  );
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<TeamRole>('EDITOR');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates = (people.items ?? []).filter((p) => !p.guest && !existing.includes(p.userId));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const who = candidates.find((c) => c.userId === userId);
    if (!who) return;
    setBusy(true);
    setError(null);
    try {
      await api.addTeamMember(company.id, teamId, userId, role);
      onAdded(who.name);
    } catch (err) {
      setError(errorMessage(err, 'team'));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      {people.error && !people.items ? (
        <LoadError message={people.error} onRetry={() => void people.reload()} />
      ) : !people.items ? (
        <Loading />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-[2_1_220px] flex-col gap-1.5">
              <label htmlFor="add-person" className="text-[14px] font-medium">
                Company member
              </label>
              <select id="add-person" required className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">Choose a person</option>
                {candidates.map((c) => (
                  <option key={c.userId} value={c.userId}>
                    {c.name} ({c.email})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-[1_1_120px] flex-col gap-1.5">
              <label htmlFor="add-role" className="text-[14px] font-medium">
                Team role
              </label>
              <select id="add-role" className="input" value={role} onChange={(e) => setRole(e.target.value as TeamRole)}>
                <option value="EDITOR">Editor</option>
                <option value="VIEWER">Viewer</option>
                <option value="OWNER">Owner</option>
              </select>
            </div>
          </div>
          {candidates.length === 0 && !people.nextCursor && (
            <p className="text-[14px] text-text-muted">Everyone in the company is already in this team. Invite people from Members.</p>
          )}
          <div className="flex flex-wrap gap-3">
            {people.nextCursor && (
              <button type="button" className="btn-ghost" disabled={people.loadingMore} onClick={() => void people.loadMore()}>
                {people.loadingMore ? 'Loading…' : 'Load more people'}
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className="btn-account" disabled={busy || !userId}>
              {busy ? 'Adding…' : 'Add to team'}
            </button>
          </div>
          <ErrorText>{error}</ErrorText>
        </>
      )}
    </form>
  );
}
