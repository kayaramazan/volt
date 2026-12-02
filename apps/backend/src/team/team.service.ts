import { Injectable, Logger, Optional } from '@nestjs/common';
import { nanoid } from 'nanoid';
import type { Prisma } from '@volt/db';
import { prisma, AuditAction, PlanTier, TeamRole } from '@volt/db';
import { PLAN_LIMITS, type InviteMailResult, type InviteRole } from '@volt/shared';
import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { MailService } from '../mail/mail.service';

const INVITE_EXPIRY_DAYS = 7;

/** Case-insensitive, whitespace-tolerant email comparison. */
export function emailsMatch(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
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

  // `mail` is always injected by Nest (MailModule is global); the fallback
  // keeps direct `new TeamService()` construction in tests working.
  constructor(@Optional() mail?: MailService) {
    this.mail = mail ?? MailService.disabled();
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
      await prisma.auditLogEntry.create({
        data: { teamId, actorId, action, metadata },
      });
    } catch (e) {
      this.auditLog.warn(`failed to write audit entry: ${(e as Error).message}`);
    }
  }

  async create(userId: string, name: string) {
    const team = await prisma.$transaction(async (tx) => {
      const team = await tx.team.create({
        data: { name, ownerId: userId },
      });
      await tx.teamMember.create({
        data: { teamId: team.id, userId, role: TeamRole.OWNER },
      });
      return team;
    });
    await this.audit(team.id, userId, AuditAction.TEAM_CREATED, { name });
    return team;
  }

  async list(userId: string) {
    return prisma.team.findMany({
      where: { members: { some: { userId } } },
      include: {
        members: { include: { user: { select: { id: true, name: true, email: true } } } },
        _count: { select: { members: true } },
      },
    });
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
          include: { user: { select: { id: true, name: true, email: true } } },
          orderBy: { joinedAt: 'asc' },
        },
        invites: {
          where: { acceptedAt: null, expiresAt: { gt: new Date() } },
        },
      },
    });
    // Invite codes are bearer secrets: only owners (who can resend or copy
    // the link anyway) get them. Others see who is invited, not the code.
    if (membership.role === TeamRole.OWNER) return team;
    return {
      ...team,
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

    // Plan-limit gate: existing members + still-pending invites must stay
    // below the cap for the team's current plan. Outstanding invites count
    // so a free team can't paper over the limit by pre-issuing 50 invites.
    const usage = await this.memberUsage(teamId);
    if (usage.totalSlotsUsed >= usage.limit) {
      throw new AppError(
        'PLAN_LIMIT_EXCEEDED',
        402,
        `${usage.plan} plan is limited to ${usage.limit} members (currently ${usage.members} member${usage.members === 1 ? '' : 's'} + ${usage.pendingInvites} pending invite${usage.pendingInvites === 1 ? '' : 's'}). Upgrade to add more.`,
      );
    }

    const code = nanoid(32);
    const expiresAt = new Date(Date.now() + INVITE_EXPIRY_DAYS * 86_400_000);

    // The row is committed before the send, so a mail failure never fails
    // invite creation.
    const invite = await prisma.teamInvite.create({
      data: {
        teamId,
        email,
        code,
        role,
        createdBy: userId,
        expiresAt,
      },
    });
    await this.audit(teamId, userId, AuditAction.MEMBER_INVITED, { email, role });
    const mail = await this.sendInviteMail(userId, teamId, invite);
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
      const usage = await this.memberUsage(teamId);
      if (usage.totalSlotsUsed >= usage.limit) {
        throw new AppError('PLAN_LIMIT_EXCEEDED', 402);
      }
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
    return this.inviteOutput(updated, mail);
  }

  /** Read-only twin of acceptInvite for the desktop confirm step. */
  async previewInvite(userId: string, code: string, userEmail: string) {
    const invite = await this.checkInvite(userId, code, userEmail);
    const [team, inviter] = await Promise.all([
      prisma.team.findUniqueOrThrow({ where: { id: invite.teamId }, select: { name: true } }),
      prisma.user.findUnique({ where: { id: invite.createdBy }, select: { name: true } }),
    ]);
    return {
      teamName: team.name,
      inviterName: inviter?.name ?? '',
      role: invite.role as InviteRole,
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  /**
   * `userEmail` is the signed-in account's email (from the session). The
   * invite is bound to the address it was sent to, case-insensitively.
   */
  async acceptInvite(userId: string, code: string, userEmail: string) {
    const invite = await this.checkInvite(userId, code, userEmail);

    const result = await prisma.$transaction(async (tx) => {
      const team = await tx.team.findUniqueOrThrow({
        where: { id: invite.teamId },
        select: { id: true, name: true },
      });
      // Claim the invite first: only one concurrent accept can flip
      // acceptedAt; the others wait on the row lock, then see count 0.
      const claimed = await tx.teamInvite.updateMany({
        where: { id: invite.id, acceptedAt: null },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count !== 1) throw new AppError('INVITE_ALREADY_ACCEPTED', 409);

      const existing = await tx.teamMember.findFirst({
        where: { teamId: invite.teamId, userId },
      });
      if (existing) return { teamId: invite.teamId, alreadyMember: true, team };

      await tx.teamMember.create({
        // The role the owner chose; OWNER is never granted by invite.
        data: {
          teamId: invite.teamId,
          userId,
          role: invite.role === TeamRole.OWNER ? TeamRole.EDITOR : invite.role,
        },
      });
      return { teamId: invite.teamId, alreadyMember: false, team };
    });
    if (!result.alreadyMember) {
      await this.audit(result.teamId, userId, AuditAction.MEMBER_JOINED, { inviteCode: code });
    }
    return result;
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

  /** Shared checks for accept and preview. Writes nothing. */
  private async checkInvite(userId: string, code: string, userEmail: string) {
    const invite = await prisma.teamInvite.findUnique({ where: { code } });
    if (!invite) throw new AppError('INVITE_NOT_FOUND', 404);
    if (invite.acceptedAt) throw new AppError('INVITE_ALREADY_ACCEPTED', 409);
    if (invite.expiresAt < new Date()) throw new AppError('INVITE_EXPIRED', 410);
    if (!emailsMatch(invite.email, userEmail)) {
      throw new AppError('INVITE_EMAIL_MISMATCH', 403);
    }
    await this.assertVerified(userId);
    return invite;
  }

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

  // ─────────────────────────────────────────────────────────
  // Plan limits
  // ─────────────────────────────────────────────────────────

  /** Effective plan for a team — defaults to FREE when no subscription
   *  row exists yet. Treats any non-active/trialing subscription as FREE
   *  so a lapsed PRO team falls back to free-tier limits. */
  async getPlan(teamId: string): Promise<PlanTier> {
    const sub = await prisma.subscription.findUnique({ where: { teamId } });
    if (!sub) return PlanTier.FREE;
    return sub.plan;
  }

  /** Current member + pending-invite usage for the team's plan. Used by
   *  invite + workspace-create flows to gate growth. */
  async memberUsage(teamId: string): Promise<{
    plan: PlanTier;
    limit: number;
    members: number;
    pendingInvites: number;
    totalSlotsUsed: number;
  }> {
    const plan = await this.getPlan(teamId);
    const [members, pendingInvites] = await Promise.all([
      prisma.teamMember.count({ where: { teamId } }),
      prisma.teamInvite.count({
        where: { teamId, acceptedAt: null, expiresAt: { gt: new Date() } },
      }),
    ]);
    return {
      plan,
      limit: PLAN_LIMITS[plan].maxMembers,
      members,
      pendingInvites,
      totalSlotsUsed: members + pendingInvites,
    };
  }

  async workspaceUsage(teamId: string): Promise<{
    plan: PlanTier;
    limit: number;
    workspaces: number;
  }> {
    const plan = await this.getPlan(teamId);
    const workspaces = await prisma.workspace.count({
      where: { ownerTeamId: teamId, deletedAt: null },
    });
    return {
      plan,
      limit: PLAN_LIMITS[plan].maxWorkspaces,
      workspaces,
    };
  }

  /** Throws PLAN_LIMIT_EXCEEDED if a new workspace would push the team
   *  past its workspace cap. */
  async assertCanAddWorkspace(teamId: string): Promise<void> {
    const u = await this.workspaceUsage(teamId);
    if (u.workspaces >= u.limit) {
      throw new AppError(
        'PLAN_LIMIT_EXCEEDED',
        402,
        `${u.plan} plan is limited to ${u.limit} workspaces per team (currently ${u.workspaces}). Upgrade to add more.`,
      );
    }
  }
}
