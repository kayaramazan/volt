// F2-01/F2-02: member panel, leave, transfer ownership and delete team.
// Loaded lazily by TeamsModal (own chunk). Members are fetched only while the
// "Members" row is expanded; no polling, no timers.

import { useState, type FormEvent } from 'react';
import { ChevronDown, ChevronRight, Mail, UserMinus, X } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { useTeamAdmin, useTeamDetail } from '@/hooks/useData';
import { toast } from '@/stores/toasts';
import {
  deleteConfirmed,
  findSelf,
  GUEST_TOOLTIP,
  isGuest,
  memberRowView,
  pageSlice,
  teamAdminErrorMessage,
  teamFooterView,
  transferCandidates,
  viewerRole,
} from '@/lib/team-permissions';
import { inviteResultView } from '@/lib/auth-flow';
import type { InviteResult, TeamInviteRow, TeamMember, TeamRoleValue, TeamSummary } from '@/lib/team-admin-types';

const ROLE_OPTIONS = [
  { value: 'OWNER', label: 'Owner' },
  { value: 'EDITOR', label: 'Editor' },
  { value: 'VIEWER', label: 'Viewer' },
];

const roleText = (r: string) => r.charAt(0).toUpperCase() + r.slice(1).toLowerCase();
const ErrorBox = ({ children }: { children: string }) => (
  <div className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-xs text-error">{children}</div>
);

type Confirm =
  | { kind: 'remove'; member: TeamMember }
  | { kind: 'leave' }
  | { kind: 'transfer' }
  | { kind: 'delete' }
  | null;

export default function TeamMembersPanel({ team, email }: { team: TeamSummary; email: string | null | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const [pages, setPages] = useState(1);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingRole, setPendingRole] = useState<string | null>(null);
  const admin = useTeamAdmin();
  const detail = useTeamDetail(expanded ? team.id : null);

  // The list query already carries members, so the footer never needs a fetch;
  // the expanded list prefers the fresher detail response.
  const listMembers = team.members ?? [];
  const members = detail.data?.members ?? listMembers;
  const viewer = viewerRole(team, email);
  const selfId = findSelf(listMembers, email)?.userId ?? null;
  const footer = teamFooterView(viewer, listMembers);
  const { shown, hasMore } = pageSlice(members, pages);
  const count = team._count?.members ?? members.length;

  async function changeRole(member: TeamMember, role: TeamRoleValue) {
    setError(null);
    setPendingRole(member.userId);
    try {
      await admin.mutateAsync({ op: 'setRole', teamId: team.id, userId: member.userId, role });
    } catch (e) {
      setError(teamAdminErrorMessage(e, "Couldn't change the role. Try again."));
    } finally {
      setPendingRole(null);
    }
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted hover:text-text"
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        Members ({count})
      </button>

      {error && (
        <div className="mt-2">
          <ErrorBox>{error}</ErrorBox>
        </div>
      )}

      {expanded && (
        <div className="mt-2 rounded border border-border bg-bg-elevated p-2">
          {detail.isLoading && !detail.data && listMembers.length === 0 ? (
            <p className="text-[11px] text-text-muted">Loading members…</p>
          ) : detail.isError && !detail.data ? (
            <div className="space-y-2">
              <ErrorBox>Couldn't load members.</ErrorBox>
              <Button size="sm" variant="ghost" onClick={() => detail.refetch()}>
                Retry
              </Button>
            </div>
          ) : members.length === 0 ? (
            <p className="text-[11px] text-text-muted">No members yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {shown.map((m) => {
                const row = memberRowView(viewer, m, selfId);
                return (
                  <li key={m.userId} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-13 text-text">
                        {m.user.name}
                        {row.isSelf && <span className="text-text-muted"> (you)</span>}
                        {isGuest(m) && (
                          <span
                            className="ml-1.5 rounded border border-border px-1 py-px text-[10px] text-text-muted"
                            title={GUEST_TOOLTIP}
                            aria-label={GUEST_TOOLTIP}
                            role="note"
                          >
                            Guest
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-text-muted">{m.user.email}</div>
                    </div>
                    {row.canChangeRole ? (
                      <Select
                        value={m.role}
                        options={ROLE_OPTIONS}
                        disabled={pendingRole === m.userId}
                        onChange={(e) => changeRole(m, e.target.value as TeamRoleValue)}
                        aria-label={`Role of ${m.user.name}`}
                        className="w-28"
                      />
                    ) : (
                      <span className="w-28 px-2 text-xs text-text-muted">{roleText(m.role)}</span>
                    )}
                    {pendingRole === m.userId && <span className="text-[11px] text-text-muted">Saving…</span>}
                    {row.canRemove && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${m.user.name}`}
                        onClick={() => setConfirm({ kind: 'remove', member: m })}
                      >
                        <UserMinus size={12} />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {viewer === 'OWNER' && (detail.data?.invites?.length ?? 0) > 0 && (
            <PendingInvites teamId={team.id} invites={detail.data!.invites!} onError={setError} />
          )}
          {hasMore && (
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => setPages((p) => p + 1)}>
              Show more
            </Button>
          )}
        </div>
      )}

      {(footer.showLeave || footer.soleOwnerHint || footer.showTransferDelete) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {footer.showLeave && (
            <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: 'leave' })}>
              Leave team
            </Button>
          )}
          {footer.soleOwnerHint && (
            <span className="text-[11px] text-text-muted">
              You are the only owner. Transfer ownership before leaving.
            </span>
          )}
          {footer.showTransferDelete && (
            <div className="ml-auto flex gap-2">
              <Button size="sm" onClick={() => setConfirm({ kind: 'transfer' })}>
                Transfer ownership
              </Button>
              <Button size="sm" variant="danger" onClick={() => setConfirm({ kind: 'delete' })}>
                Delete team
              </Button>
            </div>
          )}
        </div>
      )}

      {confirm?.kind === 'remove' && (
        <RemoveDialog team={team} member={confirm.member} onClose={() => setConfirm(null)} />
      )}
      {confirm?.kind === 'leave' && <LeaveDialog team={team} onClose={() => setConfirm(null)} />}
      {confirm?.kind === 'transfer' && (
        <TransferDialog team={team} candidates={transferCandidates(listMembers, selfId)} onClose={() => setConfirm(null)} />
      )}
      {confirm?.kind === 'delete' && <DeleteDialog team={team} onClose={() => setConfirm(null)} />}
    </div>
  );
}

function PendingInvites({
  teamId,
  invites,
  onError,
}: {
  teamId: string;
  invites: TeamInviteRow[];
  onError: (msg: string | null) => void;
}) {
  const admin = useTeamAdmin();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function resend(inv: TeamInviteRow) {
    setBusyId(inv.id);
    onError(null);
    try {
      const r = (await admin.mutateAsync({ op: 'resendInvite', teamId, inviteId: inv.id })) as InviteResult;
      const v = inviteResultView(inv.email, r);
      if (v.kind === 'sent') toast.success(v.text);
      else {
        // Mail is off or failed: put the shareable link on the clipboard.
        if (v.link) void navigator.clipboard.writeText(v.link);
        toast.info(v.text, v.link ? 'Invite link copied.' : undefined);
      }
    } catch (e) {
      onError(teamAdminErrorMessage(e, "Couldn't resend the invite. Try again."));
    } finally {
      setBusyId(null);
    }
  }

  async function cancel(inv: TeamInviteRow) {
    setBusyId(inv.id);
    onError(null);
    try {
      await admin.mutateAsync({ op: 'cancelInvite', teamId, inviteId: inv.id });
      toast.success('Invite canceled.');
    } catch (e) {
      onError(teamAdminErrorMessage(e, "Couldn't cancel the invite. Try again."));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mt-3 border-t border-border pt-2">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">Pending invites</div>
      <ul className="space-y-1.5">
        {invites.map((inv) => (
          <li key={inv.id} className="flex items-center gap-2">
            <div className="min-w-0 flex-1 truncate text-[11px] text-text">{inv.email}</div>
            <span className="text-[11px] text-text-muted">{roleText(inv.role ?? 'EDITOR')}</span>
            <Button size="sm" variant="ghost" disabled={busyId === inv.id} onClick={() => resend(inv)}>
              <Mail size={11} />
              Resend
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Cancel invite for ${inv.email}`}
              disabled={busyId === inv.id}
              onClick={() => cancel(inv)}
            >
              <X size={12} />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RemoveDialog({ team, member, onClose }: { team: TeamSummary; member: TeamMember; onClose: () => void }) {
  const admin = useTeamAdmin();
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setError(null);
    try {
      await admin.mutateAsync({ op: 'removeMember', teamId: team.id, userId: member.userId });
      toast.success(`Removed ${member.user.name}.`);
      onClose();
    } catch (e) {
      setError(teamAdminErrorMessage(e, "Couldn't remove the member. Try again."));
    }
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Remove ${member.user.name}?`}>
      <div className="space-y-3">
        {error && <ErrorBox>{error}</ErrorBox>}
        <p className="text-xs text-text-muted">
          They will lose access to this team's workspaces. Their local copies stay on their device.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" data-autofocus onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={admin.isPending} onClick={run}>
            Remove
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function LeaveDialog({ team, onClose }: { team: TeamSummary; onClose: () => void }) {
  const admin = useTeamAdmin();
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setError(null);
    try {
      await admin.mutateAsync({ op: 'leave', teamId: team.id });
      toast.success(`You left ${team.name}.`);
      onClose();
    } catch (e) {
      setError(teamAdminErrorMessage(e, "Couldn't leave the team. Try again."));
    }
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Leave ${team.name}?`}>
      <div className="space-y-3">
        {error && <ErrorBox>{error}</ErrorBox>}
        <p className="text-xs text-text-muted">
          You will lose access to this team's workspaces. You can rejoin only with a new invite.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" data-autofocus onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={admin.isPending} onClick={run}>
            Leave team
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function TransferDialog({
  team,
  candidates,
  onClose,
}: {
  team: TeamSummary;
  candidates: TeamMember[];
  onClose: () => void;
}) {
  const admin = useTeamAdmin();
  const [newOwnerId, setNewOwnerId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const options = candidates
    .slice(0, 25)
    .map((m) => ({ value: m.userId, label: `${m.user.name} (${m.user.email})` }));
  async function run() {
    const target = candidates.find((m) => m.userId === newOwnerId);
    if (!target) return;
    setError(null);
    try {
      await admin.mutateAsync({ op: 'transfer', teamId: team.id, newOwnerId });
      toast.success(`${target.user.name} is now the owner.`);
      onClose();
    } catch (e) {
      setError(teamAdminErrorMessage(e, "Couldn't transfer ownership. Try again."));
    }
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Transfer ownership of ${team.name}`}>
      <div className="space-y-3">
        {error && <ErrorBox>{error}</ErrorBox>}
        <div>
          <label className="mb-1 block text-xs text-text-muted">New owner</label>
          <Select
            value={newOwnerId}
            options={options}
            placeholder="Choose a member"
            disabled={options.length === 0}
            onChange={(e) => setNewOwnerId(e.target.value)}
            aria-label="New owner"
            className="w-full"
          />
          {options.length === 0 && <p className="mt-1 text-[11px] text-text-muted">Invite a member first.</p>}
        </div>
        <p className="text-xs text-text-muted">You will become an editor. This can't be undone by you.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" data-autofocus onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={!newOwnerId || admin.isPending} onClick={run}>
            {admin.isPending ? 'Transferring…' : 'Transfer'}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function DeleteDialog({ team, onClose }: { team: TeamSummary; onClose: () => void }) {
  const admin = useTeamAdmin();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ok = deleteConfirmed(team.name, typed);
  async function run(e?: FormEvent) {
    e?.preventDefault();
    if (!ok || admin.isPending) return;
    setError(null);
    try {
      await admin.mutateAsync({ op: 'deleteTeam', teamId: team.id });
      toast.success('Team deleted.');
      onClose();
    } catch (err) {
      setError(teamAdminErrorMessage(err, "Couldn't delete the team. Try again."));
    }
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} title={`Delete ${team.name}?`}>
      <form onSubmit={run} className="space-y-3">
        {error && <ErrorBox>{error}</ErrorBox>}
        <p className="text-xs text-text-muted">
          This removes the team and its shared workspaces for every member. The workspaces are kept for 30 days and
          can be restored by support. Local copies on each device are kept.
        </p>
        <div>
          <label className="mb-1 block text-xs text-text-muted">Type the team name to confirm</label>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} data-autofocus />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" type="submit" disabled={!ok || admin.isPending}>
            {admin.isPending ? 'Deleting…' : 'Delete team'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
