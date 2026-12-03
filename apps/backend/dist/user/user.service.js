"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UserService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const app_error_1 = require("../common/app.error");
const account_1 = require("../billing/account");
let UserService = class UserService {
    async updateProfile(userId, data) {
        return db_1.prisma.user.update({
            where: { id: userId },
            data: { name: data.name },
            select: { id: true, email: true, name: true },
        });
    }
    /**
     * Deletes the account. Refused (409) while the user owns a team with other
     * members, owns a live company with other members (transfer first), or any
     * of their billing accounts still has a live Stripe subscription (a cascade
     * would leave Stripe charging). Otherwise, in one transaction: the
     * companies they own (live or soft-deleted; members, subscription, invites
     * and log cascade, teams.organization_id goes NULL), their solo teams and
     * the invites they sent go, then the user (RESTRICT keys stay as the net).
     */
    async deleteAccount(userId) {
        // Pre-check: user can't delete if they own a team with other members.
        // They must transfer ownership or delete the team first.
        const ownedTeams = await db_1.prisma.team.findMany({
            where: { ownerId: userId },
            include: { _count: { select: { members: true } } },
        });
        const blockingTeam = ownedTeams.find((t) => t._count.members > 1);
        if (blockingTeam) {
            throw new app_error_1.AppError('NOT_TEAM_OWNER', 409, `You own team "${blockingTeam.name}" with multiple members. Transfer ownership or delete the team first.`);
        }
        // F8-01: companies the user owns.
        const companies = await db_1.prisma.organization.findMany({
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
            throw new app_error_1.AppError('CANNOT_REMOVE_COMPANY_OWNER', 409, `You own the company "${blockingCompany.name}" with other members. Transfer ownership first.`);
        }
        const personal = await db_1.prisma.subscription.findUnique({ where: { userId } });
        if ((0, account_1.hasLiveStripeSubscription)(personal) || companies.some((c) => (0, account_1.hasLiveStripeSubscription)(c.subscription))) {
            throw new app_error_1.AppError('SUBSCRIPTION_ACTIVE', 409, 'Cancel your subscription first.');
        }
        // Cascade deletes handle the rest (workspaces, sessions, devices, memberships).
        await db_1.prisma.$transaction(async (tx) => {
            // QA D7: take the live company's membership lock first, the same lock
            // (and order) as invite accept, so the two cannot deadlock; re-check
            // its members under it. A user owns at most one live company.
            const live = companies.find((c) => !c.deletedAt);
            if (live) {
                await tx.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${`org_members:${live.id}`}::text))`;
                if ((await tx.organizationMember.count({ where: { organizationId: live.id } })) > 1) {
                    throw new app_error_1.AppError('CANNOT_REMOVE_COMPANY_OWNER', 409, `You own the company "${live.name}" with other members. Transfer ownership first.`);
                }
            }
            await tx.organization.deleteMany({ where: { ownerId: userId } });
            await tx.teamInvite.deleteMany({ where: { createdBy: userId } });
            // Only solo teams remain here (checked above); their workspaces cascade.
            await tx.team.deleteMany({ where: { ownerId: userId } });
            await tx.user.delete({ where: { id: userId } });
        });
    }
};
exports.UserService = UserService;
exports.UserService = UserService = __decorate([
    (0, common_1.Injectable)()
], UserService);
//# sourceMappingURL=user.service.js.map