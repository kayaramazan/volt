"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WorkspaceService = void 0;
exports.roleAtLeast = roleAtLeast;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const app_error_1 = require("../common/app.error");
const team_service_1 = require("../team/team.service");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const SOFT_DELETE_RECOVERY_DAYS = 30;
const ROLE_RANK = { VIEWER: 0, EDITOR: 1, OWNER: 2 };
/** True when `role` grants at least `min`. */
function roleAtLeast(role, min) {
    return ROLE_RANK[role] >= ROLE_RANK[min];
}
let WorkspaceService = class WorkspaceService {
    teams;
    entitlements;
    constructor(teams, entitlements) {
        this.teams = teams;
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
    }
    async list(userId) {
        const SUB = entitlement_service_1.EntitlementService.SUB_SELECT;
        const [personal, team, personalAcct] = await Promise.all([
            db_1.prisma.workspace.findMany({
                where: { ownerUserId: userId, deletedAt: null },
                // Same ranking as EntitlementService.canWrite (createdAt, then id).
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            }),
            db_1.prisma.workspace.findMany({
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
            this.entitlements.forUser(db_1.prisma, userId),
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
                ...(i >= personalCap ? { readOnly: 'plan' } : {}),
                // F6: what the plan allows for sharing (no extra query).
                share: this.entitlements.shareFlags(personalAcct, false),
            })),
            team: team.map(({ ownerTeam, ...w }) => {
                const acct = ownerTeam ? this.entitlements.teamAccountFromRow(ownerTeam) : null;
                return {
                    ...w,
                    ownerTeam: ownerTeam && { id: ownerTeam.id, name: ownerTeam.name },
                    role: (ownerTeam?.members[0]?.role ?? 'VIEWER'),
                    ...(acct?.eff.readOnlyOverflow ? { readOnly: 'plan' } : {}),
                    // F5: comments, notifications and presence are on (no extra query).
                    collab: !!acct && this.entitlements.hasFeature(acct, 'collaboration'),
                    // F6: publish docs, folder permissions, forks (no extra query).
                    ...(acct ? { share: this.entitlements.shareFlags(acct, true) } : {}),
                };
            }),
            account,
        };
    }
    async create(userId, name, teamId, id) {
        if (teamId) {
            await this.teams.assertEditor(userId, teamId);
            // Plan-limit gate — block once the team is at its workspace cap. Count
            // and insert share one transaction under a per-account lock (review #9).
            return db_1.prisma.$transaction(async (tx) => {
                await this.entitlements.assertCanAddWorkspaceTo(tx, { teamId });
                return tx.workspace.create({
                    data: { ...(id ? { id } : {}), name, ownerTeamId: teamId },
                });
            });
        }
        // F8-03: personal workspaces count against the user's account.
        return db_1.prisma.$transaction(async (tx) => {
            await this.entitlements.assertCanAddWorkspaceTo(tx, { userId });
            return tx.workspace.create({
                data: { ...(id ? { id } : {}), name, ownerUserId: userId },
            });
        });
    }
    async rename(userId, workspaceId, name) {
        await this.assertRole(userId, workspaceId, 'EDITOR');
        return db_1.prisma.workspace.update({
            where: { id: workspaceId },
            data: { name },
        });
    }
    /**
     * Soft delete with 30-day recovery. The workspace becomes invisible
     * in list but rows are preserved.
     */
    async softDelete(userId, workspaceId) {
        await this.assertRole(userId, workspaceId, 'OWNER');
        await db_1.prisma.workspace.update({
            where: { id: workspaceId },
            data: { deletedAt: new Date() },
        });
    }
    /**
     * Hard delete — cascades. Only callable after recovery window or by support.
     * Not exposed in MVP UI.
     */
    async hardDelete(workspaceId) {
        await db_1.prisma.workspace.delete({ where: { id: workspaceId } });
    }
    /**
     * Permanent purge of workspaces deleted > 30 days ago.
     * Called by a cron / scheduled task.
     */
    async purgeSoftDeleted() {
        const cutoff = new Date(Date.now() - SOFT_DELETE_RECOVERY_DAYS * 86_400_000);
        const result = await db_1.prisma.workspace.deleteMany({
            where: { deletedAt: { lt: cutoff } },
        });
        return result.count;
    }
    /**
     * Move personal workspace to a team (irreversible without re-creation).
     */
    async moveToTeam(userId, workspaceId, teamId) {
        const workspace = await db_1.prisma.workspace.findUnique({ where: { id: workspaceId } });
        // Only the personal owner may move it. Anyone else gets the same 404 as an
        // unknown id, so workspace existence is never revealed (F1.md).
        if (!workspace || workspace.deletedAt || workspace.ownerUserId !== userId) {
            throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 404);
        }
        await this.teams.assertEditor(userId, teamId);
        // Plan-limit gate — moving in counts the same as creating a new one
        // (same transaction and per-account lock as create).
        return db_1.prisma.$transaction(async (tx) => {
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
    async assertRole(userId, workspaceId, min) {
        const row = await db_1.prisma.workspace.findFirst({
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
        if (!row)
            throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 404);
        const { ownerTeam, ...workspace } = row;
        const role = workspace.ownerUserId === userId ? 'OWNER' : (ownerTeam?.members[0]?.role ?? 'VIEWER');
        if (!roleAtLeast(role, min)) {
            throw new app_error_1.AppError('TEAM_VIEWER_READ_ONLY', 403, role === 'VIEWER' ? undefined : `This action requires the ${min} role.`);
        }
        return { workspace, role };
    }
};
exports.WorkspaceService = WorkspaceService;
exports.WorkspaceService = WorkspaceService = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [team_service_1.TeamService,
        entitlement_service_1.EntitlementService])
], WorkspaceService);
//# sourceMappingURL=workspace.service.js.map