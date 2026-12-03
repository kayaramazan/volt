'use client';

import Link from 'next/link';
import { useMemo, useState, type FormEvent } from 'react';
import { useAccount } from '@/components/account/AccountShell';
import { ConfirmDialog } from '@/components/account/Dialog';
import { Tabs } from '@/components/account/Tabs';
import { Badge, Denied, ErrorText, InfoBox, LoadError, Loading, PageHeader } from '@/components/account/ui';
import { api, isApiError } from '@/lib/account/api';
import type { CompanyRef, InviteRow, MemberRow, OrgOverview, PlanLimitDetails, TeamRow } from '@/lib/account/types';
import { useLoad, usePaged } from '@/lib/account/useLoad';
import {
  canRemoveMember,
  errorMessage,
  formatDate,
  formatMax,
  permissions,
  planLimitText,
  roleName,
  seatLimitAdvice,
} from '@/lib/account/view';

export default function MembersPage() {
  const { account } = useAccount();
  const company = account.company;
  if (!company || !permissions(company.role).invite) return <Denied />;
  return <Members company={company} />;
}

function Members({ company }: { company: CompanyRef }) {
  const { notify } = useAccount();
  const overview = useLoad(() => api.overview(company.id), company.id);
  const [tab, setTab] = useState<'members' | 'invites'>('members');
  const [invitesVersion, setInvitesVersion] = useState(0);
  const seats = overview.data?.usage?.seats;

  if (overview.denied) return <Denied />;

  const memberCount = seats ? seats.members + seats.guests : null;
  return (
    <>
      <PageHeader
        title="Members"
        subtitle={
          seats ? `${seats.used} of ${formatMax(seats.max)} seats used. Pending invites hold a seat.` : 'People in your company and pending invites.'
        }
        actions={
          company.role === 'OWNER' && (
            <Link href="/account/billing/" className="btn-ghost">
              Add seats
            </Link>
          )
        }
      />
      {overview.error && <LoadError message={overview.error} onRetry={() => void overview.reload()} />}
      <InviteForm
        company={company}
        overview={overview.data}
        onSent={(email) => {
          notify(`Invite sent to ${email}.`);
          void overview.reload();
          setInvitesVersion((v) => v + 1);
        }}
      />
      <Tabs
        label="Members and invites"
        idPrefix="members"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'members', label: memberCount === null ? 'Members' : `Members ${memberCount}` },
          { id: 'invites', label: seats ? `Invites ${seats.pendingInvites}` : 'Invites' },
        ]}
      />
      <div id={`members-panel-${tab}`} role="tabpanel" aria-labelledby={`members-tab-${tab}`} className="flex flex-col gap-4">
        {tab === 'members' ? (
          <MembersPanel
            company={company}
            onChanged={() => {
              void overview.reload();
            }}
          />
        ) : (
          <InvitesPanel
            key={invitesVersion}
            company={company}
            onChanged={() => {
              void overview.reload();
            }}
          />
        )}
      </div>
    </>
  );
}

function InviteForm({ company, overview, onSent }: { company: CompanyRef; overview: OrgOverview | null; onSent: (email: string) => void }) {
  const teams = useLoad(() => api.teams(company.id), company.id);
  const [email, setEmail] = useState('');
  const [orgRole, setOrgRole] = useState<'MEMBER' | 'ADMIN'>('MEMBER');
  const [teamId, setTeamId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limit, setLimit] = useState<PlanLimitDetails | null>(null);

  const seats = overview?.usage?.seats;
  const full = !!seats && seats.max !== null && seats.used >= seats.max;
  const advice = seatLimitAdvice(company.role);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setLimit(null);
    const to = email.trim();
    try {
      await api.invite(company.id, { email: to, orgRole, ...(teamId ? { teamId } : {}) });
      setEmail('');
      onSent(to);
    } catch (err) {
      if (isApiError(err, 'PLAN_LIMIT_EXCEEDED')) setLimit((err.details as PlanLimitDetails) ?? null);
      else setError(errorMessage(err, 'invite'));
    } finally {
      setBusy(false);
    }
  }

  const disabled = busy || full;
  return (
    <section aria-labelledby="invite-heading" className="flex flex-col gap-3 rounded-xl border border-border bg-bg-elevated p-5">
      <h2 id="invite-heading" className="sr-only">
        Invite a member
      </h2>
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        <div className="flex flex-[3_1_260px] flex-col gap-1.5">
          <label htmlFor="invite-email" className="text-[14px] font-medium">
            Invite by email
          </label>
          <input
            id="invite-email"
            type="email"
            autoComplete="off"
            required
            disabled={full}
            placeholder="name@company.com"
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!error || undefined}
            aria-describedby={error ? 'invite-error' : full ? 'invite-full' : undefined}
          />
        </div>
        <div className="flex flex-[1_1_140px] flex-col gap-1.5">
          <label htmlFor="invite-role" className="text-[14px] font-medium">
            Company role
          </label>
          <select id="invite-role" className="input" disabled={full} value={orgRole} onChange={(e) => setOrgRole(e.target.value as 'MEMBER' | 'ADMIN')}>
            <option value="MEMBER">Member</option>
            <option value="ADMIN">Admin</option>
          </select>
        </div>
        <div className="flex flex-[1_1_160px] flex-col gap-1.5">
          <label htmlFor="invite-team" className="text-[14px] font-medium">
            Team
          </label>
          <select id="invite-team" className="input" disabled={full} value={teamId} onChange={(e) => setTeamId(e.target.value)}>
            <option value="">No team</option>
            {(teams.data?.teams ?? []).map((t: TeamRow) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn-account" disabled={disabled}>
          {busy ? 'Sending…' : 'Send invite'}
        </button>
      </form>
      {full && (
        <p id="invite-full" className="text-[14px] text-text-muted">
          No free seats.{' '}
          {advice.billingLink ? (
            <Link href="/account/billing/" className="link text-text">
              Add seats in Billing.
            </Link>
          ) : (
            advice.text
          )}
        </p>
      )}
      <ErrorText id="invite-error">{error}</ErrorText>
      {limit && (
        <div role="alert">
          <InfoBox tone="warning">
            <p>{planLimitText(limit)}</p>
            <p className="text-text-muted">
              {advice.billingLink ? (
                <Link href="/account/billing/" className="link text-text">
                  {advice.text}
                </Link>
              ) : (
                advice.text
              )}
            </p>
          </InfoBox>
        </div>
      )}
      <p className="text-[13px] text-text-muted">A team role starts as Editor; change it later in the team.</p>
    </section>
  );
}

function MembersPanel({ company, onChanged }: { company: CompanyRef; onChanged: () => void }) {
  const { account, notify } = useAccount();
  const list = usePaged<MemberRow>(
    (cursor) => api.members(company.id, cursor).then((r) => ({ items: r.members, nextCursor: r.nextCursor })),
    company.id,
  );
  const [search, setSearch] = useState('');
  const [removing, setRemoving] = useState<MemberRow | null>(null);
  const [roleBusy, setRoleBusy] = useState<string | null>(null);
  const me = account.user.id;
  const perms = permissions(company.role);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!list.items || !q) return list.items;
    return list.items.filter((m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q));
  }, [list.items, search]);

  if (list.denied) return <Denied />;
  if (list.error && !list.items) return <LoadError message={list.error} onRetry={() => void list.reload()} />;
  if (!rows || !list.items) return <Loading />;

  async function changeRole(m: MemberRow, role: 'MEMBER' | 'ADMIN') {
    setRoleBusy(m.userId);
    try {
      await api.setRole(company.id, m.userId, role);
      list.setItems((items) => items.map((x) => (x.userId === m.userId ? { ...x, role } : x)));
      notify(`${m.name} is now ${role === 'ADMIN' ? 'an admin' : 'a member'}.`);
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setRoleBusy(null);
    }
  }

  const guestTeams = (m: MemberRow) => m.teams.map((t) => t.name).join(', ') || 'company';
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="member-search" className="text-[14px] font-medium">
          Search loaded members
        </label>
        <input id="member-search" type="search" className="input bg-bg-elevated" placeholder="Name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-bg-elevated">
        <table className="stack-table w-full border-collapse text-left sm:min-w-[640px]">
          <caption className="sr-only">Company members</caption>
          <thead>
            <tr className="text-[13px] text-text-muted">
              <th scope="col" className="px-5 py-3 font-medium">
                Member
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                Company role
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                Teams
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const isMe = m.userId === me;
              const canEditRole = perms.changeRoles && !m.guest && m.role !== 'OWNER' && !isMe;
              return (
                <tr key={m.userId} className="border-t border-border max-sm:py-2">
                  <th scope="row" className="px-5 py-3.5 text-left font-normal">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {m.name}
                      {m.guest && <Badge tone="muted">Guest</Badge>}
                    </div>
                    <div className="break-all text-[13px] text-text-muted">{m.email}</div>
                  </th>
                  <td data-label="Company role" className="px-5 py-3.5">
                    {canEditRole ? (
                      <select
                        aria-label={`Company role for ${m.name}`}
                        className="input min-h-[44px] py-1.5"
                        value={m.role ?? 'MEMBER'}
                        disabled={roleBusy === m.userId}
                        onChange={(e) => void changeRole(m, e.target.value as 'MEMBER' | 'ADMIN')}
                      >
                        <option value="MEMBER">Member</option>
                        <option value="ADMIN">Admin</option>
                      </select>
                    ) : (
                      roleName(m.role, m.guest)
                    )}
                  </td>
                  <td data-label="Teams" className="px-5 py-3.5 text-text-muted">
                    {m.role === 'OWNER' ? 'All teams' : m.teams.map((t) => t.name).join(', ') || 'No team'}
                  </td>
                  <td className="px-5 py-3.5 sm:text-right">
                    {isMe ? (
                      <span className="text-[13px] text-text-muted">You</span>
                    ) : canRemoveMember(company.role, m, me) ? (
                      <button type="button" className="btn-row text-error-soft" aria-label={`Remove ${m.name}`} onClick={() => setRemoving(m)}>
                        Remove
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-5 py-4 text-text-muted">
                  No loaded member matches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-[14px] text-text-muted">
        <span>
          Showing {list.items.length}. Removing a member takes them out of every team and frees their seat; their personal workspaces
          stay with them.
        </span>
        {list.nextCursor && (
          <button type="button" className="btn-ghost" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
            {list.loadingMore ? 'Loading…' : 'Load more'}
          </button>
        )}
      </div>
      {list.error && <ErrorText>{list.error}</ErrorText>}

      {removing && (
        <ConfirmDialog
          title={removing.guest ? 'Remove guest?' : `Remove ${removing.name}?`}
          body={
            removing.guest
              ? `${removing.name} loses access to the ${guestTeams(removing)} team${removing.teams.length > 1 ? 's' : ''}. Their personal workspaces are not affected.`
              : `${removing.name} loses access to every ${company.name} team. Their personal workspaces are not affected.`
          }
          confirmLabel={removing.guest ? 'Remove guest' : 'Remove member'}
          destructive
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await api.removeMember(company.id, removing.userId);
            list.setItems((items) => items.filter((x) => x.userId !== removing.userId));
            notify(`${removing.name} was removed.`);
            onChanged();
          }}
        />
      )}
    </>
  );
}

function InvitesPanel({ company, onChanged }: { company: CompanyRef; onChanged: () => void }) {
  const { notify } = useAccount();
  const list = usePaged<InviteRow>(
    (cursor) => api.invites(company.id, cursor).then((r) => ({ items: r.invites, nextCursor: r.nextCursor })),
    company.id,
  );
  const [revoking, setRevoking] = useState<InviteRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  if (list.denied) return <Denied />;
  if (list.error && !list.items) return <LoadError message={list.error} onRetry={() => void list.reload()} />;
  if (!list.items) return <Loading />;
  if (list.items.length === 0) return <p className="text-text-muted">No pending invites.</p>;

  async function resend(i: InviteRow) {
    setBusy(i.id);
    try {
      await api.resendInvite(company.id, i.id);
      notify(`Invite sent to ${i.email}.`);
    } catch (e) {
      notify(errorMessage(e, 'invite'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="overflow-x-auto rounded-xl border border-border bg-bg-elevated">
        <table className="stack-table w-full border-collapse text-left sm:min-w-[640px]">
          <caption className="sr-only">Pending invites</caption>
          <thead>
            <tr className="text-[13px] text-text-muted">
              <th scope="col" className="px-5 py-3 font-medium">
                Email
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                Company role
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                Team
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((i) => (
              <tr key={i.id} className="border-t border-border">
                <th scope="row" className="px-5 py-3.5 text-left font-normal">
                  <div className="break-all font-medium">{i.email}</div>
                  <div className="text-[13px] text-accent">
                    Invite sent {formatDate(i.createdAt)} · expires {formatDate(i.expiresAt)}
                  </div>
                </th>
                <td data-label="Company role" className="px-5 py-3.5">
                  {roleName(i.orgRole)}
                </td>
                <td data-label="Team" className="px-5 py-3.5 text-text-muted">
                  {i.team ? `${i.team.name}${i.teamRole ? ` (${roleName(i.teamRole)})` : ''}` : 'No team'}
                </td>
                <td className="whitespace-nowrap px-5 py-3.5 sm:text-right">
                  <span className="inline-flex gap-2">
                    <button type="button" className="btn-row" aria-label={`Resend invite to ${i.email}`} disabled={busy === i.id} onClick={() => void resend(i)}>
                      Resend
                    </button>
                    <button type="button" className="btn-row text-error-soft" aria-label={`Revoke invite for ${i.email}`} onClick={() => setRevoking(i)}>
                      Revoke
                    </button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.nextCursor && (
        <button type="button" className="btn-ghost self-start" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
          {list.loadingMore ? 'Loading…' : 'Load more'}
        </button>
      )}
      {list.error && <ErrorText>{list.error}</ErrorText>}
      {revoking && (
        <ConfirmDialog
          title={`Revoke invite for ${revoking.email}?`}
          body="The invite link stops working and the seat is freed."
          confirmLabel="Revoke invite"
          destructive
          onClose={() => setRevoking(null)}
          onConfirm={async () => {
            await api.revokeInvite(company.id, revoking.id);
            list.setItems((items) => items.filter((x) => x.id !== revoking.id));
            notify(`Invite for ${revoking.email} revoked.`);
            onChanged();
          }}
        />
      )}
    </>
  );
}
