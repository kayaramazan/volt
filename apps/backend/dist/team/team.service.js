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
exports.TeamService = exports.emailsMatch = void 0;
exports.withGuestFlag = withGuestFlag;
const common_1 = require("@nestjs/common");
const nanoid_1 = require("nanoid");
const db_1 = require("@volt/db");
const app_error_1 = require("../common/app.error");
const rate_limit_1 = require("../common/rate-limit");
const mail_service_1 = require("../mail/mail.service");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const company_service_1 = require("../company/company.service");
const account_notifier_1 = require("../company/account-notifier");
const INVITE_EXPIRY_DAYS = 7;
var company_service_2 = require("../company/company.service");
Object.defineProperty(exports, "emailsMatch", { enumerable: true, get: function () { return company_service_2.emailsMatch; } });
const MEMBER_USER_SELECT = {
    id: true,
    name: true,
    email: true,
    organizationMembership: { select: { organizationId: true } },
};
/**
 * Additive `guest` flag on team member rows (F8 defect round 1): true when the
 * team belongs to a company and the member is not in that company. The
 * membership used to compute it is not sent.
 */
function withGuestFlag(teamOrgId, members) {
    return members.map(({ user: { organizationMembership, ...user }, ...m }) => ({
        ...m,
        user,
        guest: !!teamOrgId && organizationMembership?.organizationId !== teamOrgId,
    }));
}
let TeamService = class TeamService {
    auditLog = new common_1.Logger('TeamAudit');
    /** Resend: 1 per invite per 60 s, 20 per owner per hour (bounded, no timer). */
    // Low volume: 2k keys each keeps the worst case around 0.3 MB.
    resendPerInvite = new rate_limit_1.FixedWindowLimiter({ max: 1, windowMs: 60_000, maxKeys: 2_000 });
    resendPerOwner = new rate_limit_1.FixedWindowLimiter({
        max: 20,
        windowMs: 60 * 60 * 1000,
        maxKeys: 2_000,
    });
    mail;
    entitlements;
    companies;
    notifier;
    // `mail` and `entitlements` are always injected by Nest (both modules are
    // global), `companies` via CompanyModule; the fallbacks keep direct
    // `new TeamService()` construction in tests working.
    constructor(mail, entitlements, companies, notifier) {
        this.notifier = notifier ?? new account_notifier_1.AccountNotifier();
        this.mail = mail ?? mail_service_1.MailService.disabled();
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
        this.companies = companies ?? new company_service_1.CompanyService(this.mail, undefined, this.entitlements);
    }
    /** Best-effort audit hook — never fails the user-visible mutation (errors
     *  are logged). Awaited (one indexed insert) so the row lands before the
     *  call returns instead of racing later writes.
     *  Kept inline here to avoid a circular DI between TeamModule and
     *  AuditModule (which itself imports TeamModule for the assertOwner
     *  guard on /teams/:id/audit-log). */
    async audit(teamId, actorId, action, metadata = {}) {
        try {
            // F8-08: team rows carry their company so the company log sees them.
            const team = await db_1.prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
            await db_1.prisma.auditLogEntry.create({
                data: { teamId, organizationId: team?.organizationId ?? null, actorId, action, metadata },
            });
        }
        catch (e) {
            this.auditLog.warn(`failed to write audit entry: ${e.message}`);
        }
    }
    /**
     * POST /teams (old and new desktops, F8-01): company OWNER/ADMIN → the
     * team joins their company; no company → a company with the team's name
     * is created (7-day trial); company MEMBER → 403 COMPANY_ROLE. Audited
     * by the company service in the same transaction.
     */
    async create(userId, name) {
        return this.companies.createTeamForCaller(userId, name);
    }
    async list(userId) {
        const teams = await db_1.prisma.team.findMany({
            where: { members: { some: { userId } } },
            include: {
                members: { include: { user: { select: MEMBER_USER_SELECT } } },
                _count: { select: { members: true } },
            },
        });
        return teams.map((t) => ({ ...t, members: withGuestFlag(t.organizationId, t.members) }));
    }
    async getDetail(userId, teamId) {
        const membership = await db_1.prisma.teamMember.findFirst({
            where: { teamId, userId },
        });
        if (!membership)
            throw new app_error_1.AppError('NOT_TEAM_MEMBER', 404);
        const team = await db_1.prisma.team.findUniqueOrThrow({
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
        if (membership.role === db_1.TeamRole.OWNER)
            return out;
        return {
            ...out,
            invites: team.invites.map(({ code: _code, ...rest }) => rest),
        };
    }
    async invite(userId, teamId, email, role = 'EDITOR') {
        await this.assertOwner(userId, teamId);
        if (role === db_1.TeamRole.OWNER) {
            throw new app_error_1.AppError('NOT_TEAM_OWNER', 400, 'Invites cannot grant the owner role.');
        }
        await this.assertVerified(userId);
        // Refuse invite if the email already belongs to a member of this team
        const existingUser = await db_1.prisma.user.findUnique({ where: { email } });
        if (existingUser) {
            const alreadyMember = await db_1.prisma.teamMember.findFirst({
                where: { teamId, userId: existingUser.id },
            });
            if (alreadyMember) {
                throw new app_error_1.AppError('NOT_TEAM_MEMBER', 409, 'User is already a member.');
            }
        }
        const code = (0, nanoid_1.nanoid)(32);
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
        }
        else {
            await this.assertLegacySeat(teamId);
            invite = await db_1.prisma.teamInvite.create({ data });
        }
        await this.audit(teamId, userId, db_1.AuditAction.MEMBER_INVITED, { email, role });
        const mail = await this.sendInviteMail(userId, teamId, invite);
        // F5-02: an invitee with open streams sees the invite in the bell at once.
        await this.notifier.notifyInvitee(email);
        return this.inviteOutput(invite, mail);
    }
    /** Owner only. Hard-deletes a pending invite, freeing its plan slot. */
    async cancelInvite(actorId, teamId, inviteId) {
        await this.assertOwner(actorId, teamId);
        const res = await db_1.prisma.teamInvite.deleteMany({
            where: { id: inviteId, teamId, acceptedAt: null },
        });
        if (res.count === 0)
            throw new app_error_1.AppError('INVITE_NOT_FOUND', 404);
    }
    /** Owner only. Same code, expiry pushed to now + 7 days, mail sent again. */
    async resendInvite(actorId, teamId, inviteId) {
        await this.assertOwner(actorId, teamId);
        const invite = await db_1.prisma.teamInvite.findFirst({ where: { id: inviteId, teamId } });
        if (!invite)
            throw new app_error_1.AppError('INVITE_NOT_FOUND', 404);
        if (invite.acceptedAt)
            throw new app_error_1.AppError('INVITE_ALREADY_ACCEPTED', 409);
        await this.assertVerified(actorId);
        // An expired invite no longer holds a plan slot; reviving it must fit.
        if (invite.expiresAt <= new Date()) {
            const orgId = await this.companyOf(teamId);
            if (orgId)
                await this.companies.withSeat(orgId, teamId, async () => undefined);
            else
                await this.assertLegacySeat(teamId);
        }
        if (this.resendPerInvite.isLimited(invite.id) || this.resendPerOwner.isLimited(actorId)) {
            throw new app_error_1.AppError('RATE_LIMITED', 429);
        }
        this.resendPerInvite.hit(invite.id);
        this.resendPerOwner.hit(actorId);
        const updated = await db_1.prisma.teamInvite.update({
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
    async previewInvite(userId, code, userEmail) {
        const p = await this.companies.previewInvite(userId, code, userEmail);
        return {
            teamName: p.teamName ?? p.company?.name ?? '',
            inviterName: p.inviterName,
            role: (p.teamRole ?? 'EDITOR'),
            expiresAt: p.expiresAt,
        };
    }
    /**
     * `userEmail` is the signed-in account's email (from the session). The
     * invite is bound to the address it was sent to, case-insensitively.
     */
    async acceptInvite(userId, code, userEmail) {
        // F8-01: one company per user. A user in another company gets 409
        // ALREADY_IN_COMPANY (with their company's name) and the invite stays usable.
        const r = await this.companies.acceptInvite(userId, code, userEmail);
        return { teamId: r.teamId, alreadyMember: r.alreadyMember, team: r.team, company: r.company };
    }
    async updateMemberRole(actorId, teamId, userId, role) {
        await this.assertOwner(actorId, teamId);
        if (actorId === userId && role !== db_1.TeamRole.OWNER) {
            // Owner trying to demote self — verify another owner exists
            const ownersCount = await db_1.prisma.teamMember.count({
                where: { teamId, role: db_1.TeamRole.OWNER },
            });
            if (ownersCount <= 1) {
                throw new app_error_1.AppError('CANNOT_REMOVE_LAST_OWNER', 409);
            }
        }
        const previous = await db_1.prisma.teamMember.findUnique({
            where: { teamId_userId: { teamId, userId } },
        });
        // Same clean 404 as removeMember instead of a Prisma P2025 500.
        if (!previous)
            throw new app_error_1.AppError('NOT_TEAM_MEMBER', 404);
        const updated = await db_1.prisma.teamMember.update({
            where: { teamId_userId: { teamId, userId } },
            data: { role },
        });
        await this.audit(teamId, actorId, db_1.AuditAction.MEMBER_ROLE_CHANGED, {
            targetUserId: userId,
            fromRole: previous?.role,
            toRole: role,
        });
        return updated;
    }
    async removeMember(actorId, teamId, userId) {
        if (actorId !== userId) {
            await this.assertOwner(actorId, teamId);
        }
        const member = await db_1.prisma.teamMember.findUnique({
            where: { teamId_userId: { teamId, userId } },
        });
        if (!member)
            throw new app_error_1.AppError('NOT_TEAM_MEMBER', 404);
        if (member.role === db_1.TeamRole.OWNER) {
            const ownersCount = await db_1.prisma.teamMember.count({
                where: { teamId, role: db_1.TeamRole.OWNER },
            });
            if (ownersCount <= 1) {
                throw new app_error_1.AppError('CANNOT_REMOVE_LAST_OWNER', 409);
            }
        }
        await db_1.prisma.teamMember.delete({
            where: { teamId_userId: { teamId, userId } },
        });
        await this.audit(teamId, actorId, db_1.AuditAction.MEMBER_REMOVED, {
            targetUserId: userId,
            selfRemoval: actorId === userId,
        });
        await this.notifier.evictFromTeams(userId, [teamId]);
    }
    async transferOwnership(actorId, teamId, newOwnerId) {
        await this.assertOwner(actorId, teamId);
        // Promote-then-demote on the same row would leave the team with no OWNER.
        if (newOwnerId === actorId) {
            throw new app_error_1.AppError('CANNOT_REMOVE_LAST_OWNER', 400, 'You already own this team. Pick another member.');
        }
        const newOwnerMember = await db_1.prisma.teamMember.findUnique({
            where: { teamId_userId: { teamId, userId: newOwnerId } },
        });
        if (!newOwnerMember) {
            throw new app_error_1.AppError('NOT_TEAM_MEMBER', 404, 'New owner must be an existing team member.');
        }
        await db_1.prisma.$transaction([
            db_1.prisma.team.update({
                where: { id: teamId },
                data: { ownerId: newOwnerId },
            }),
            db_1.prisma.teamMember.update({
                where: { teamId_userId: { teamId, userId: newOwnerId } },
                data: { role: db_1.TeamRole.OWNER },
            }),
            db_1.prisma.teamMember.update({
                where: { teamId_userId: { teamId, userId: actorId } },
                data: { role: db_1.TeamRole.EDITOR },
            }),
        ]);
        await this.audit(teamId, actorId, db_1.AuditAction.OWNERSHIP_TRANSFERRED, {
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
    async delete(actorId, teamId) {
        await this.assertOwner(actorId, teamId);
        // Audit BEFORE delete since the team is cascade-deleted along with
        // its audit entries; this record is mostly for monitoring/aggregation.
        await this.audit(teamId, actorId, db_1.AuditAction.TEAM_DELETED, {});
        const now = new Date();
        await db_1.prisma.$transaction([
            db_1.prisma.workspace.updateMany({
                where: { ownerTeamId: teamId, deletedAt: null },
                data: { ownerTeamId: null, ownerUserId: actorId, deletedAt: now },
            }),
            // Already soft-deleted ones keep their original deletedAt.
            db_1.prisma.workspace.updateMany({
                where: { ownerTeamId: teamId },
                data: { ownerTeamId: null, ownerUserId: actorId },
            }),
            db_1.prisma.team.delete({ where: { id: teamId } }),
        ]);
    }
    // ─────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────
    /**
     * When the server sends real email, sending and accepting invites need a
     * verified address. Without SMTP nobody could verify, so the gate is off.
     */
    async assertVerified(userId) {
        if (!this.mail.configured)
            return;
        const user = await db_1.prisma.user.findUnique({
            where: { id: userId },
            select: { emailVerifiedAt: true },
        });
        if (!user?.emailVerifiedAt)
            throw new app_error_1.AppError('EMAIL_NOT_VERIFIED', 403);
    }
    /** Awaited (the owner waits for the result) but bounded by the SMTP
     *  timeouts; never throws. */
    async sendInviteMail(inviterId, teamId, invite) {
        try {
            const [team, inviter] = await Promise.all([
                db_1.prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { name: true } }),
                db_1.prisma.user.findUniqueOrThrow({
                    where: { id: inviterId },
                    select: { name: true, email: true },
                }),
            ]);
            await this.mail.sendInvite({
                to: invite.email,
                teamName: team.name,
                inviterName: inviter.name,
                inviterEmail: inviter.email,
                role: invite.role === db_1.TeamRole.VIEWER ? 'VIEWER' : 'EDITOR',
                code: invite.code,
            });
            return this.mail.configured ? 'sent' : 'disabled';
        }
        catch (e) {
            this.mail.logFailure('invite', e);
            return this.mail.configured ? 'failed' : 'disabled';
        }
    }
    inviteOutput(invite, mail) {
        return {
            ...invite,
            mail,
            mailConfigured: this.mail.configured,
            link: this.mail.link('invite', invite.code),
        };
    }
    async companyOf(teamId) {
        const t = await db_1.prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
        return t?.organizationId ?? null;
    }
    /** Pre-F8 per-team limit, for a team the backfill has not given a company yet. */
    async assertLegacySeat(teamId) {
        const usage = await this.entitlements.memberUsage(teamId);
        if (usage.totalSlotsUsed >= usage.limit) {
            throw new app_error_1.AppError('PLAN_LIMIT_EXCEEDED', 402, `${usage.plan} plan is limited to ${usage.limit} members (currently ${usage.members} member${usage.members === 1 ? '' : 's'} + ${usage.pendingInvites} pending invite${usage.pendingInvites === 1 ? '' : 's'}). Upgrade to add more.`);
        }
    }
    async assertMember(userId, teamId) {
        const membership = await db_1.prisma.teamMember.findFirst({
            where: { teamId, userId },
        });
        if (!membership)
            throw new app_error_1.AppError('NOT_TEAM_MEMBER', 404);
        return membership.role;
    }
    async assertOwner(userId, teamId) {
        const membership = await db_1.prisma.teamMember.findFirst({
            where: { teamId, userId },
        });
        if (!membership)
            throw new app_error_1.AppError('NOT_TEAM_MEMBER', 404);
        if (membership.role !== db_1.TeamRole.OWNER) {
            throw new app_error_1.AppError('NOT_TEAM_OWNER', 403);
        }
    }
    /** OWNER or EDITOR — i.e. anyone with write access to team-owned data. */
    async assertEditor(userId, teamId) {
        const role = await this.assertMember(userId, teamId);
        if (role === db_1.TeamRole.VIEWER) {
            throw new app_error_1.AppError('TEAM_VIEWER_READ_ONLY', 403, 'VIEWERs cannot modify team data.');
        }
        return role;
    }
};
exports.TeamService = TeamService;
exports.TeamService = TeamService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Optional)()),
    __param(1, (0, common_1.Optional)()),
    __param(2, (0, common_1.Optional)()),
    __param(3, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [mail_service_1.MailService,
        entitlement_service_1.EntitlementService,
        company_service_1.CompanyService,
        account_notifier_1.AccountNotifier])
], TeamService);
//# sourceMappingURL=team.service.js.map