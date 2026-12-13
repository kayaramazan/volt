import { Injectable } from '@nestjs/common';
import { prisma } from '@volt/db';
import { AppError } from '../common/app.error';
import { hasLiveSubscription } from '../billing/account';

@Injectable()
export class UserService {
  async updateProfile(userId: string, data: { name?: string; emailNotifications?: boolean }) {
    return prisma.user.update({
      where: { id: userId },
      data: { name: data.name, emailNotifications: data.emailNotifications },
      select: { id: true, email: true, name: true, emailNotifications: true },
    });
  }

  /**
   * Deletes the account. Refused (409) while the user owns a team with other
   * members, owns a live company with other members (transfer first), or any
   * of their billing accounts still has a live paid subscription (a cascade
   * would leave Polar charging). Otherwise, in one transaction: the
   * companies they own (live or soft-deleted; members, subscription, invites
   * and log cascade, teams.organization_id goes NULL), their solo teams and
   * the invites they sent go, then the user (RESTRICT keys stay as the net).
   */
  async deleteAccount(userId: string) {
    // Pre-check: user can't delete if they own a team with other members.
    // They must transfer ownership or delete the team first.
    const ownedTeams = await prisma.team.findMany({
      where: { ownerId: userId },
      include: { _count: { select: { members: true } } },
    });
    const blockingTeam = ownedTeams.find((t) => t._count.members > 1);
    if (blockingTeam) {
      throw new AppError(
        'NOT_TEAM_OWNER',
        409,
        `You own team "${blockingTeam.name}" with multiple members. Transfer ownership or delete the team first.`,
      );
    }

    // F8-01: companies the user owns.
    const companies = await prisma.organization.findMany({
      where: { ownerId: userId },
      select: {
        id: true,
        name: true,
        deletedAt: true,
        subscription: true,
        _count: { select: { members: true } },
      },
    });
    const blockingCompany = companies.find((c) => !c.deletedAt && c._count.members > 1);
    if (blockingCompany) {
      throw new AppError(
        'CANNOT_REMOVE_COMPANY_OWNER',
        409,
        `You own the company "${blockingCompany.name}" with other members. Transfer ownership first.`,
      );
    }
    const personal = await prisma.subscription.findUnique({ where: { userId } });
    if (hasLiveSubscription(personal) || companies.some((c) => hasLiveSubscription(c.subscription))) {
      throw new AppError('SUBSCRIPTION_ACTIVE', 409, 'Cancel your subscription first.');
    }

    // Cascade deletes handle the rest (workspaces, sessions, devices, memberships).
    await prisma.$transaction(async (tx) => {
      // QA D7: take the live company's membership lock first, the same lock
      // (and order) as invite accept, so the two cannot deadlock; re-check
      // its members under it. A user owns at most one live company.
      const live = companies.find((c) => !c.deletedAt);
      if (live) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_members:${live.id}`}::text))`;
        if ((await tx.organizationMember.count({ where: { organizationId: live.id } })) > 1) {
          throw new AppError(
            'CANNOT_REMOVE_COMPANY_OWNER',
            409,
            `You own the company "${live.name}" with other members. Transfer ownership first.`,
          );
        }
      }
      await tx.organization.deleteMany({ where: { ownerId: userId } });
      await tx.teamInvite.deleteMany({ where: { createdBy: userId } });
      // Only solo teams remain here (checked above); their workspaces cascade.
      await tx.team.deleteMany({ where: { ownerId: userId } });
      await tx.user.delete({ where: { id: userId } });
    });
  }
}
