import { Injectable, Logger, Optional } from '@nestjs/common';
import { nanoid } from 'nanoid';
import type { Prisma } from '@volt/db';
import { prisma, AuditAction, TeamRole } from '@volt/db';
import type { InviteMailResult, InviteRole } from '@volt/shared';
import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { MailService } from '../mail/mail.service';
import { EntitlementService } from '../entitlements/entitlement.service';
import { CompanyService } from '../company/company.service';
import { AccountNotifier } from '../company/account-notifier';

const INVITE_EXPIRY_DAYS = 7;

export { emailsMatch } from '../company/company.service';

const MEMBER_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  organizationMembership: { select: { organizationId: true } },
} as const;

/**
 * Additive `guest` flag on team member rows (F8 defect round 1): true when the
 * team belongs to a company and the member is not in that company. The
 * membership used to compute it is not sent.
 */
export function withGuestFlag<M extends { user: { id: string; name: string; email: string; organizationMembership: { organizationId: string } | null } }>(
  teamOrgId: string | null,
  members: M[],
) {
  return members.map(({ user: { organizationMembership, ...user }, ...m }) => ({
    ...m,
    user,
    guest: !!teamOrgId && organizationMembership?.organizationId !== teamOrgId,
  }));
}

@Injectable()
export class TeamService {
  private readonly auditLog = new Logger('TeamAudit');

  /** Resend: 1 per invite per 60 s, 20 per owner per hour (bounded, no timer). */
  // Low volume: 2k keys each keeps the worst case around 0.3 MB.
  readonly resendPerInvite = new FixedWindowLimiter({ max: 1, windowMs: 60_000, maxKeys: 2_000 });
  readonly resendPerOwner = new FixedWindowLimiter({
    max: 20,
    windowMs: 60 * 60 * 1000,
    maxKeys: 2_000,
  });

  private readonly mail: MailService;
  private readonly entitlements: EntitlementService;
  private readonly companies: CompanyService;
  private readonly notifier: AccountNotifier;

  // `mail` and `entitlements` are always injected by Nest (both modules are
  // global), `companies` via CompanyModule; the fallbacks keep direct
  // `new TeamService()` construction in tests working.
  constructor(
    @Optional() mail?: MailService,
    @Optional() entitlements?: EntitlementService,
    @Optional() companies?: CompanyService,
    @Optional() notifier?: AccountNotifier,
  ) {
    this.notifier = notifier ?? new AccountNotifier();
    this.mail = mail ?? MailService.disabled();
    this.entitlements = entitlements ?? new EntitlementService();
    this.companies = companies ?? new CompanyService(this.mail, undefined, this.entitlements);
  }

  /** Best-effort audit hook — never fails the user-visible mutation (errors
   *  are logged). Awaited (one indexed insert) so the row lands before the
   *  call returns instead of racing later writes.
   *  Kept inline here to avoid a circular DI between TeamModule and
   *  AuditModule (which itself imports TeamModule for the assertOwner
   *  guard on /teams/:id/audit-log). */
  private async audit(
    teamId: string,
    actorId: string | null,
    action: AuditAction,
    metadata: Prisma.InputJsonValue = {},
  ): Promise<void> {
    try {
      // F8-08: team rows carry their company so the company log sees them.
      const team = await prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
      await prisma.auditLogEntry.create({
        data: { teamId, organizationId: team?.organizationId ?? null, actorId, action, metadata },
      });
    } catch (e) {
      this.auditLog.warn(`failed to write audit entry: ${(e as Error).message}`);
    }
  }

  /**
   * POST /teams (old and new desktops, F8-01): company OWNER/ADMIN → the
   * team joins their company; no company → a company with the team's name
   * is created (7-day trial); company MEMBER → 403 COMPANY_ROLE. Audited
   * by the company service in the same transaction.
   */
  async create(userId: string, name: string) {
    return this.companies.createTeamForCaller(userId, name);
  }

  async list(userId: string) {
    const teams = await prisma.team.findMany({
      where: { members: { some: { userId } } },
      include: {
        members: { include: { user: { select: MEMBER_USER_SELECT } } },
        _count: { select: { members: true } },
      },
    });
    return teams.map((t) => ({ ...t, members: withGuestFlag(t.organizationId, t.members) }));
  }

  async getDetail(userId: string, teamId: string) {
    const membership = await prisma.teamMember.findFirst({
      where: { teamId, userId },
    });
    if (!membership) throw new AppError('NOT_TEAM_MEMBER', 404);

    const team = await prisma.team.findUniqueOrThrow({
      where: { id: teamId },
      include: {
        members: {
          include: { user: { select: MEMBER_USER_SELECT } },
          orderBy: { joinedAt: 'asc' },
        },
        invites: {
          where: { acceptedAt: null, expiresAt: { gt: new Date() } },
        },
      },
    });
    const out = { ...team, members: withGuestFlag(team.organizationId, team.members) };
    // Invite codes are bearer secrets: only owners (who can resend or copy
    // the link anyway) get them. Others see who is invited, not the code.
    if (membership.role === TeamRole.OWNER) return out;
    return {
      ...out,
      invites: team.invites.map(({ code: _code, ...rest }) => rest),
    };
  }

  async invite(userId: string, teamId: string, email: string, role: InviteRole = 'EDITOR') {
    await this.assertOwner(userId, teamId);
    if ((role as string) === TeamRole.OWNER) {
      throw new AppError('NOT_TEAM_OWNER', 400, 'Invites cannot grant the owner role.');
    }
    await this.assertVerified(userId);

    // Refuse invite if the email already belongs to a member of this team
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      const alreadyMember = await prisma.teamMember.findFirst({
        where: { teamId, userId: existingUser.id },
      });
      if (alreadyMember) {
        throw new AppError('NOT_TEAM_MEMBER', 409, 'User is already a member.');
      }
    }

    const code = nanoid(32);
    const expiresAt = new Date(Date.now() + INVITE_EXPIRY_DAYS * 86_400_000);
    const data = { teamId, email, code, role, createdBy: userId, expiresAt };

    // Plan-limit gate: members + guests + still-pending invites. Outstanding
    // invites count so a plan can't be papered over by pre-issuing invites.
    // A company team counts the company's seats (F8-02); a team without a
    // company (pre-backfill) keeps its own per-team limit.
    // The row is committed before the send, so a mail failure never fails
    // invite creation.
    const orgId = await this.companyOf(teamId);
    let invite;
    if (orgId) {
      invite = await this.companies.withSeat(orgId, teamId, (tx) => tx.teamInvite.create({ data }));
    } else {
      await this.assertLegacySeat(teamId);
      invite = await prisma.teamInvite.create({ data });
    }
    await this.audit(teamId, userId, AuditAction.MEMBER_INVITED, { email, role });
    const mail = await this.sendInviteMail(userId, teamId, invite);
    // F5-02: an invitee with open streams sees the invite in the bell at once.
    await this.notifier.notifyInvitee(email);
    return this.inviteOutput(invite, mail);
  }

  /** Owner only. Hard-deletes a pending invite, freeing its plan slot. */
  async cancelInvite(actorId: string, teamId: string, inviteId: string): Promise<void> {
    await this.assertOwner(actorId, teamId);
    const res = await prisma.teamInvite.deleteMany({
      where: { id: inviteId, teamId, acceptedAt: null },
    });
    if (res.count === 0) throw new AppError('INVITE_NOT_FOUND', 404);
  }

  /** Owner only. Same code, expiry pushed to now + 7 days, mail sent again. */
  async resendInvite(actorId: string, teamId: string, inviteId: string) {
    await this.assertOwner(actorId, teamId);
    const invite = await prisma.teamInvite.findFirst({ where: { id: inviteId, teamId } });
    if (!invite) throw new AppError('INVITE_NOT_FOUND', 404);
    if (invite.acceptedAt) throw new AppError('INVITE_ALREADY_ACCEPTED', 409);
    await this.assertVerified(actorId);

    // An expired invite no longer holds a plan slot; reviving it must fit.
    if (invite.expiresAt <= new Date()) {
      const orgId = await this.companyOf(teamId);
      if (orgId) await this.companies.withSeat(orgId, teamId, async () => undefined);
      else await this.assertLegacySeat(teamId);
    }

    if (this.resendPerInvite.isLimited(invite.id) || this.resendPerOwner.isLimited(actorId)) {
      throw new AppError('RATE_LIMITED', 429);
    }
    this.resendPerInvite.hit(invite.id);
    this.resendPerOwner.hit(actorId);

    const updated = await prisma.teamInvite.update({
      where: { id: invite.id },
      data: { expiresAt: new Date(Date.now() + INVITE_EXPIRY_DAYS * 86_400_000) },
    });
    const mail = await this.sendInviteMail(actorId, teamId, updated);
    await this.notifier.notifyInvitee(updated.email);
    return this.inviteOutput(updated, mail);
  }

  /** Read-only twin of acceptInvite for the desktop confirm step. Exactly
   *  these four fields (F2 no-leak rule). A company invite without a team
   *  shows the company name as `teamName`; the one-company block surfaces
   *  as 409 ALREADY_IN_COMPANY on accept (the web uses /org-invites/:code). */
  async previewInvite(userId: string, code: string, userEmail: string) {
    const p = await this.companies.previewInvite(userId, code, userEmail);
    return {
      teamName: p.teamName ?? p.company?.name ?? '',
      inviterName: p.inviterName,
      role: (p.teamRole ?? 'EDITOR') as InviteRole,
      expiresAt: p.expiresAt,
    };
  }

  /**
   * `userEmail` is the signed-in account's email (from the session). The
   * invite is bound to the address it was sent to, case-insensitively.
   */
  async acceptInvite(userId: string, code: string, userEmail: string) {
    // F8-01: one company per user. A user in another company gets 409
    // ALREADY_IN_COMPANY (with their company's name) and the invite stays usable.
    const r = await this.companies.acceptInvite(userId, code, userEmail);
    return { teamId: r.teamId, alreadyMember: r.alreadyMember, team: r.team, company: r.company };
  }

  async updateMemberRole(
    actorId: string,
    teamId: string,
    userId: string,
    role: TeamRole,
  ) {
    await this.assertOwner(actorId, teamId);

    if (actorId === userId && role !== TeamRole.OWNER) {
      // Owner trying to demote self — verify another owner exists
      const ownersCount = await prisma.teamMember.count({
        where: { teamId, role: TeamRole.OWNER },
      });
      if (ownersCount <= 1) {
        throw new AppError('CANNOT_REMOVE_LAST_OWNER', 409);
      }
    }

    const previous = await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
    });
    // Same clean 404 as removeMember instead of a Prisma P2025 500.
    if (!previous) throw new AppError('NOT_TEAM_MEMBER', 404);
    const updated = await prisma.teamMember.update({
      where: { teamId_userId: { teamId, userId } },
      data: { role },
    });
    await this.audit(teamId, actorId, AuditAction.MEMBER_ROLE_CHANGED, {
      targetUserId: userId,
      fromRole: previous?.role,
      toRole: role,
    });
    return updated;
  }

  async removeMember(actorId: string, teamId: string, userId: string) {
    if (actorId !== userId) {
      await this.assertOwner(actorId, teamId);
    }

    const member = await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
    });
    if (!member) throw new AppError('NOT_TEAM_MEMBER', 404);

    if (member.role === TeamRole.OWNER) {
      const ownersCount = await prisma.teamMember.count({
        where: { teamId, role: TeamRole.OWNER },
      });
      if (ownersCount <= 1) {
        throw new AppError('CANNOT_REMOVE_LAST_OWNER', 409);
      }
    }

    await prisma.teamMember.delete({
      where: { teamId_userId: { teamId, userId } },
    });
    await this.audit(teamId, actorId, AuditAction.MEMBER_REMOVED, {
      targetUserId: userId,
      selfRemoval: actorId === userId,
    });
    await this.notifier.evictFromTeams(userId, [teamId]);
  }

  async transferOwnership(actorId: string, teamId: string, newOwnerId: string) {
    await this.assertOwner(actorId, teamId);
    // Promote-then-demote on the same row would leave the team with no OWNER.
    if (newOwnerId === actorId) {
      throw new AppError('CANNOT_REMOVE_LAST_OWNER', 400, 'You already own this team. Pick another member.');
    }

    const newOwnerMember = await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId: newOwnerId } },
    });
    if (!newOwnerMember) {
      throw new AppError('NOT_TEAM_MEMBER', 404, 'New owner must be an existing team member.');
    }

    await prisma.$transaction([
      prisma.team.update({
        where: { id: teamId },
        data: { ownerId: newOwnerId },
      }),
      prisma.teamMember.update({
        where: { teamId_userId: { teamId, userId: newOwnerId } },
        data: { role: TeamRole.OWNER },
      }),
      prisma.teamMember.update({
        where: { teamId_userId: { teamId, userId: actorId } },
        data: { role: TeamRole.EDITOR },
      }),
    ]);
    await this.audit(teamId, actorId, AuditAction.OWNERSHIP_TRANSFERRED, {
      newOwnerId,
      previousOwnerId: actorId,
    });
  }

  /**
   * The team row goes; its workspaces don't. In the same transaction every
   * team workspace moves to the deleting owner and is soft-deleted, so it
   * sits in the 30-day recovery window (purgeSoftDeleted) instead of being
   * cascade-destroyed for every member. Exactly one owner stays set.
   */
  async delete(actorId: string, teamId: string) {
    await this.assertOwner(actorId, teamId);
    // Audit BEFORE delete since the team is cascade-deleted along with
    // its audit entries; this record is mostly for monitoring/aggregation.
    await this.audit(teamId, actorId, AuditAction.TEAM_DELETED, {});
    const now = new Date();
    await prisma.$transaction([
      prisma.workspace.updateMany({
        where: { ownerTeamId: teamId, deletedAt: null },
        data: { ownerTeamId: null, ownerUserId: actorId, deletedAt: now },
      }),
      // Already soft-deleted ones keep their original deletedAt.
      prisma.workspace.updateMany({
        where: { ownerTeamId: teamId },
        data: { ownerTeamId: null, ownerUserId: actorId },
      }),
      prisma.team.delete({ where: { id: teamId } }),
    ]);
  }

  // ─────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────

  /**
   * When the server sends real email, sending and accepting invites need a
   * verified address. Without SMTP nobody could verify, so the gate is off.
   */
  async assertVerified(userId: string): Promise<void> {
    if (!this.mail.configured) return;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { emailVerifiedAt: true },
    });
    if (!user?.emailVerifiedAt) throw new AppError('EMAIL_NOT_VERIFIED', 403);
  }

  /** Awaited (the owner waits for the result) but bounded by the SMTP
   *  timeouts; never throws. */
  private async sendInviteMail(
    inviterId: string,
    teamId: string,
    invite: { email: string; code: string; role: TeamRole },
  ): Promise<InviteMailResult> {
    try {
      const [team, inviter] = await Promise.all([
        prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { name: true } }),
        prisma.user.findUniqueOrThrow({
          where: { id: inviterId },
          select: { name: true, email: true },
        }),
      ]);
      await this.mail.sendInvite({
        to: invite.email,
        teamName: team.name,
        inviterName: inviter.name,
        inviterEmail: inviter.email,
        role: invite.role === TeamRole.VIEWER ? 'VIEWER' : 'EDITOR',
        code: invite.code,
      });
      return this.mail.configured ? 'sent' : 'disabled';
    } catch (e) {
      this.mail.logFailure('invite', e);
      return this.mail.configured ? 'failed' : 'disabled';
    }
  }

  private inviteOutput<T extends { code: string }>(invite: T, mail: InviteMailResult) {
    return {
      ...invite,
      mail,
      mailConfigured: this.mail.configured,
      link: this.mail.link('invite', invite.code),
    };
  }

  private async companyOf(teamId: string): Promise<string | null> {
    const t = await prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
    return t?.organizationId ?? null;
  }

  /** Pre-F8 per-team limit, for a team the backfill has not given a company yet. */
  private async assertLegacySeat(teamId: string): Promise<void> {
    const usage = await this.entitlements.memberUsage(teamId);
    if (usage.totalSlotsUsed >= usage.limit) {
      throw new AppError(
        'PLAN_LIMIT_EXCEEDED',
        402,
        `${usage.plan} plan is limited to ${usage.limit} members (currently ${usage.members} member${usage.members === 1 ? '' : 's'} + ${usage.pendingInvites} pending invite${usage.pendingInvites === 1 ? '' : 's'}). Upgrade to add more.`,
      );
    }
  }

  async assertMember(userId: string, teamId: string): Promise<TeamRole> {
    const membership = await prisma.teamMember.findFirst({
      where: { teamId, userId },
    });
    if (!membership) throw new AppError('NOT_TEAM_MEMBER', 404);
    return membership.role;
  }

  async assertOwner(userId: string, teamId: string) {
    const membership = await prisma.teamMember.findFirst({
      where: { teamId, userId },
    });
    if (!membership) throw new AppError('NOT_TEAM_MEMBER', 404);
    if (membership.role !== TeamRole.OWNER) {
      throw new AppError('NOT_TEAM_OWNER', 403);
    }
  }

  /** OWNER or EDITOR — i.e. anyone with write access to team-owned data. */
  async assertEditor(userId: string, teamId: string): Promise<TeamRole> {
    const role = await this.assertMember(userId, teamId);
    if (role === TeamRole.VIEWER) {
      throw new AppError('TEAM_VIEWER_READ_ONLY', 403, 'VIEWERs cannot modify team data.');
    }
    return role;
  }
}
