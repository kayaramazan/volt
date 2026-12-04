import { Injectable, Optional } from '@nestjs/common';
import { prisma } from '@volt/db';
import type { TeamRole } from '@volt/shared';
import { AppError } from '../common/app.error';
import { TeamService } from '../team/team.service';
import { EntitlementService } from '../entitlements/entitlement.service';

const SOFT_DELETE_RECOVERY_DAYS = 30;

const ROLE_RANK: Record<TeamRole, number> = { VIEWER: 0, EDITOR: 1, OWNER: 2 };

/** True when `role` grants at least `min`. */
export function roleAtLeast(role: TeamRole, min: TeamRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[min];
}

@Injectable()
export class WorkspaceService {
  private readonly entitlements: EntitlementService;

  constructor(
    private readonly teams: TeamService,
    @Optional() entitlements?: EntitlementService,
  ) {
    this.entitlements = entitlements ?? new EntitlementService();
  }

  async list(userId: string) {
    const SUB = EntitlementService.SUB_SELECT;
    const [personal, team, personalAcct] = await Promise.all([
      prisma.workspace.findMany({
        where: { ownerUserId: userId, deletedAt: null },
        // Same ranking as EntitlementService.canWrite (createdAt, then id).
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.workspace.findMany({
        where: {
          deletedAt: null,
          ownerTeamId: { not: null },
          ownerTeam: { members: { some: { userId } } },
        },
        orderBy: { createdAt: 'asc' },
        include: {
          ownerTeam: {
            select: {
              id: true,
              name: true,
              // Caller's own membership only: the role rides on the same query.
              members: { where: { userId }, select: { role: true } },
              // F8-04: the subscription that bills the workspace, same query.
              organizationId: true,
              subscription: { select: SUB },
              organization: { select: { subscription: { select: SUB } } },
            },
          },
        },
      }),
      this.entitlements.forUser(prisma, userId),
    ]);

    // F8-04: oldest `workspaces` personal workspaces stay writable when the
    // personal account lapsed from a paid plan; the rest are read-only.
    const personalCap = personalAcct.eff.readOnlyOverflow
      ? this.entitlements.limit(personalAcct, 'workspaces')
      : Number.POSITIVE_INFINITY;
    const account = await this.entitlements.accountView(userId, personalAcct);

    return {
      // null = personal workspace (shared contract, WorkspaceRole).
      personal: personal.map((w, i) => ({
        ...w,
        role: null,
        ...(i >= personalCap ? { readOnly: 'plan' as const } : {}),
        // F6: what the plan allows for sharing (no extra query).
        share: this.entitlements.shareFlags(personalAcct, false),
      })),
      team: team.map(({ ownerTeam, ...w }) => {
        const acct = ownerTeam ? this.entitlements.teamAccountFromRow(ownerTeam) : null;
        return {
          ...w,
          ownerTeam: ownerTeam && { id: ownerTeam.id, name: ownerTeam.name },
          role: (ownerTeam?.members[0]?.role ?? 'VIEWER') as TeamRole,
          ...(acct?.eff.readOnlyOverflow ? { readOnly: 'plan' as const } : {}),
          // F5: comments, notifications and presence are on (no extra query).
          collab: !!acct && this.entitlements.hasFeature(acct, 'collaboration'),
          // F6: publish docs, folder permissions, forks (no extra query).
          ...(acct ? { share: this.entitlements.shareFlags(acct, true) } : {}),
        };
      }),
      account,
    };
  }

  async create(userId: string, name: string, teamId?: string, id?: string) {
    if (teamId) {
      await this.teams.assertEditor(userId, teamId);
      // Plan-limit gate — block once the team is at its workspace cap. Count
      // and insert share one transaction under a per-account lock (review #9).
      return prisma.$transaction(async (tx) => {
        await this.entitlements.assertCanAddWorkspaceTo(tx, { teamId });
        return tx.workspace.create({
          data: { ...(id ? { id } : {}), name, ownerTeamId: teamId },
        });
      });
    }
    // F8-03: personal workspaces count against the user's account.
    return prisma.$transaction(async (tx) => {
      await this.entitlements.assertCanAddWorkspaceTo(tx, { userId });
      return tx.workspace.create({
        data: { ...(id ? { id } : {}), name, ownerUserId: userId },
      });
    });
  }

  async rename(userId: string, workspaceId: string, name: string) {
    await this.assertRole(userId, workspaceId, 'EDITOR');
    return prisma.workspace.update({
      where: { id: workspaceId },
      data: { name },
    });
  }

  /**
   * Soft delete with 30-day recovery. The workspace becomes invisible
   * in list but rows are preserved.
   */
  async softDelete(userId: string, workspaceId: string) {
    await this.assertRole(userId, workspaceId, 'OWNER');
    await prisma.workspace.update({
      where: { id: workspaceId },
      data: { deletedAt: new Date() },
    });
  }

  /**
   * Hard delete — cascades. Only callable after recovery window or by support.
   * Not exposed in MVP UI.
   */
  async hardDelete(workspaceId: string) {
    await prisma.workspace.delete({ where: { id: workspaceId } });
  }

  /**
   * Permanent purge of workspaces deleted > 30 days ago.
   * Called by a cron / scheduled task.
   */
  async purgeSoftDeleted() {
    const cutoff = new Date(Date.now() - SOFT_DELETE_RECOVERY_DAYS * 86_400_000);
    const result = await prisma.workspace.deleteMany({
      where: { deletedAt: { lt: cutoff } },
    });
    return result.count;
  }

  /**
   * Move personal workspace to a team (irreversible without re-creation).
   */
  async moveToTeam(userId: string, workspaceId: string, teamId: string) {
    const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    // Only the personal owner may move it. Anyone else gets the same 404 as an
    // unknown id, so workspace existence is never revealed (F1.md).
    if (!workspace || workspace.deletedAt || workspace.ownerUserId !== userId) {
      throw new AppError('WORKSPACE_NOT_FOUND', 404);
    }
    await this.teams.assertEditor(userId, teamId);
    // Plan-limit gate — moving in counts the same as creating a new one
    // (same transaction and per-account lock as create).
    return prisma.$transaction(async (tx) => {
      await this.entitlements.assertCanAddWorkspaceTo(tx, { teamId });
      return tx.workspace.update({
        where: { id: workspaceId },
        data: { ownerUserId: null, ownerTeamId: teamId },
      });
    });
  }

  /**
   * Central access + role check. Used everywhere — sync, rename, delete.
   * One query: the workspace plus the caller's own team membership.
   *
   * - Personal workspace owner counts as OWNER.
   * - Non-member (or missing/deleted workspace) → 404 WORKSPACE_NOT_FOUND, so
   *   workspace existence is never revealed.
   * - Member whose role is below `min` → 403 TEAM_VIEWER_READ_ONLY.
   */
  async assertRole(userId: string, workspaceId: string, min: TeamRole) {
    const row = await prisma.workspace.findFirst({
      where: {
        id: workspaceId,
        deletedAt: null,
        OR: [
          { ownerUserId: userId },
          { ownerTeam: { members: { some: { userId } } } },
        ],
      },
      include: {
        ownerTeam: { select: { members: { where: { userId }, select: { role: true } } } },
      },
    });
    if (!row) throw new AppError('WORKSPACE_NOT_FOUND', 404);
    const { ownerTeam, ...workspace } = row;
    const role: TeamRole =
      workspace.ownerUserId === userId ? 'OWNER' : (ownerTeam?.members[0]?.role ?? 'VIEWER');
    if (!roleAtLeast(role, min)) {
      throw new AppError(
        'TEAM_VIEWER_READ_ONLY',
        403,
        role === 'VIEWER' ? undefined : `This action requires the ${min} role.`,
      );
    }
    return { workspace, role };
  }
}
