"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.EntitlementService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../common/app.error");
const SUB_SELECT = {
    plan: true,
    status: true,
    stripeSubscriptionId: true,
    stripeCustomerId: true,
    currentPeriodEnd: true,
    cancelAtPeriodEnd: true,
    seats: true,
    trialEndsAt: true,
    graceUntil: true,
    // Read by effectivePlan as `everPaid` (second review must-fix 1).
    everPaidAt: true,
};
const iso = (d) => (d ? d.toISOString() : null);
function view(eff) {
    return {
        plan: eff.plan,
        state: eff.state,
        graceUntil: iso(eff.graceUntil),
        trialEndsAt: iso(eff.trialEndsAt),
        endsAt: iso(eff.endsAt),
        readOnlyOverflow: eff.readOnlyOverflow,
    };
}
/**
 * F8-03: plan limits and usage. The only backend code that reads `PLANS` or
 * the `Subscription` table for limits. Stateless (global prisma), so tests
 * may construct it directly. No cache: every check reads the row in the
 * caller's transaction, so a webhook takes effect at the next request.
 */
let EntitlementService = class EntitlementService {
    // ─────────────────────────────────────────────────────────
    // Accounts
    // ─────────────────────────────────────────────────────────
    account(kind, id, sub, now = new Date()) {
        const plan = kind === 'team' && sub ? { ...sub, plan: (0, shared_1.teamLegacyTier)(sub.plan) } : sub;
        // A team or company with no subscription row is a migrated Free team
        // (user decision 3): it keeps the pre-phase-8 Free team limits.
        const fallback = kind === 'user' ? 'FREE' : 'TEAM_LEGACY_FREE';
        return {
            kind,
            id,
            eff: (0, shared_1.effectivePlan)(plan, now, fallback),
            seatQuantity: sub?.seats ?? null,
        };
    }
    async forUser(db, userId) {
        const sub = await db.subscription.findUnique({ where: { userId }, select: SUB_SELECT });
        return this.account('user', userId, sub);
    }
    async forOrg(db, organizationId) {
        const sub = await db.subscription.findUnique({ where: { organizationId }, select: SUB_SELECT });
        return this.account('org', organizationId, sub ?? null);
    }
    /** Account of a team: its company's, else its own legacy row. */
    async forTeam(db, teamId) {
        const team = await db.team.findUnique({
            where: { id: teamId },
            select: {
                organizationId: true,
                subscription: { select: SUB_SELECT },
                organization: { select: { subscription: { select: SUB_SELECT } } },
            },
        });
        if (team?.organizationId) {
            return this.account('org', team.organizationId, team.organization?.subscription ?? null);
        }
        return this.account('team', teamId, team?.subscription ?? null);
    }
    /** One query: the workspace with the subscription that bills it. */
    async forWorkspace(db, workspaceId) {
        const ws = await db.workspace.findUniqueOrThrow({
            where: { id: workspaceId },
            select: {
                id: true,
                ownerUserId: true,
                ownerTeamId: true,
                createdAt: true,
                ownerUser: { select: { subscription: { select: SUB_SELECT } } },
                ownerTeam: {
                    select: {
                        organizationId: true,
                        subscription: { select: SUB_SELECT },
                        organization: { select: { subscription: { select: SUB_SELECT } } },
                    },
                },
            },
        });
        const { ownerUser, ownerTeam, ...ref } = ws;
        let account;
        if (ref.ownerUserId) {
            account = this.account('user', ref.ownerUserId, ownerUser?.subscription ?? null);
        }
        else if (ownerTeam?.organizationId) {
            account = this.account('org', ownerTeam.organizationId, ownerTeam.organization?.subscription ?? null);
        }
        else {
            account = this.account('team', ref.ownerTeamId, ownerTeam?.subscription ?? null);
        }
        return { account, ws: ref };
    }
    // ─────────────────────────────────────────────────────────
    // Limits
    // ─────────────────────────────────────────────────────────
    limit(acct, key) {
        return (0, shared_1.planLimit)(acct.eff, key, acct.seatQuantity);
    }
    /** Boolean plan features. */
    hasFeature(acct, key) {
        return shared_1.PLANS[acct.eff.limits][key];
    }
    /** F6: `share` of `GET /api/workspaces`, from the account already resolved (no query). */
    shareFlags(acct, team) {
        const def = shared_1.PLANS[acct.eff.limits];
        return {
            publish: def.publishedDocs > 0,
            folderAcl: team && def.folderPermissions,
            forks: team && def.forks,
        };
    }
    /**
     * F6-04: published pages of the billing account that owns `ws`, across all
     * its live workspaces (the cap `publishedDocs` is per account; per team for
     * 'team'-scope legacy plans, which have none).
     */
    async publishedDocCount(db, acct, ws) {
        const owner = acct.kind === 'user'
            ? { ownerUserId: acct.id }
            : acct.kind === 'team' || shared_1.PLANS[acct.eff.limits].scope === 'team'
                ? { ownerTeamId: ws.ownerTeamId ?? acct.id }
                : { ownerTeam: { organizationId: acct.id } };
        return db.publishedDoc.count({ where: { workspace: { ...owner, deletedAt: null } } });
    }
    /**
     * F6-04: may this account publish a page? 402 when the plan has none
     * (Free, legacy). For a new page the per-account cap is checked under the
     * same advisory lock as workspace creation, so two publishes cannot both
     * pass at `max - 1`. Needs the transaction that also writes the page.
     */
    async assertCanPublish(db, acct, ws, isNewPage) {
        const max = this.limit(acct, 'publishedDocs');
        if (max <= 0)
            throw this.limitError(acct, 'publishedDocs', 0, 0);
        if (!isNewPage)
            return;
        await this.lockWorkspaceCap(db, acct);
        this.assert(acct, 'publishedDocs', await this.publishedDocCount(db, acct, ws));
    }
    /** 'team' for TEAM_LEGACY_* plans: seat and workspace caps apply per team. */
    seatScope(acct) {
        return shared_1.PLANS[acct.eff.limits].scope;
    }
    auditRetentionDays(acct) {
        return shared_1.PLANS[acct.eff.limits].auditRetentionDays;
    }
    /** F4: change-history retention in days. `eff.limits` keeps the paid plan
     *  through grace, so a downgrade shortens the window only after grace. */
    changeHistoryDays(acct) {
        return shared_1.PLANS[acct.eff.limits].changeHistoryDays;
    }
    /** Stripe price id of a plan and interval, from the env key in PLANS. */
    priceIdFor(plan, interval) {
        const def = shared_1.PLANS[plan];
        const key = def ? (interval === 'YEAR' ? def.priceEnv.year : def.priceEnv.month) : null;
        return (key && process.env[key]) || null;
    }
    /**
     * Plan and interval of a Stripe price id, for an account kind (F8-02:
     * never from metadata). The Pro price on a company is a migrated paying
     * team that kept its price (user decision 3): TEAM_LEGACY_PRO.
     */
    planFromPriceId(priceId, kind) {
        const candidates = kind === 'user' ? ['PRO'] : kind === 'org' ? ['BUSINESS', 'TEAM_LEGACY_PRO'] : ['TEAM_LEGACY_PRO', 'BUSINESS'];
        for (const plan of candidates) {
            for (const interval of ['MONTH', 'YEAR']) {
                if (this.priceIdFor(plan, interval) === priceId)
                    return { plan: plan, interval };
            }
        }
        return null;
    }
    /** 402 PLAN_LIMIT_EXCEEDED unless `used + delta` fits (shrinking always fits). */
    assert(acct, key, used, delta = 1) {
        const max = this.limit(acct, key);
        if ((0, shared_1.withinLimit)(max, used, delta))
            return;
        throw this.limitError(acct, key, max, used);
    }
    limitError(acct, key, max, used) {
        const plan = acct.eff.limits;
        // Seats can always be bought; other caps only by a bigger plan.
        const upgradable = key === 'seats' || acct.eff.state === 'restricted' || plan !== 'BUSINESS';
        return new app_error_1.AppError('PLAN_LIMIT_EXCEEDED', 402, key === 'collaboration'
            ? 'Comments and presence are part of the Business plan.'
            : key === 'folderPermissions'
                ? 'Folder permissions are part of the Business plan.'
                : key === 'publishedDocs'
                    ? max <= 0
                        ? 'Published documentation pages are part of the Pro plan.'
                        : `Your plan allows ${max} published pages.`
                    : `Your plan allows ${max} ${key === 'sharedWorkspaces' ? 'shared workspaces' : key}.`, { details: { limit: key, max, used, plan, upgradable } });
    }
    /**
     * F8-04: may this account's workspace be written? False only when the
     * account lapsed from a paid plan past grace (`readOnlyOverflow`):
     * every company workspace, or personal workspaces beyond the Free
     * `workspaces` cap ranked by createdAt (oldest stay writable).
     */
    async canWrite(db, acct, ws) {
        if (!acct.eff.readOnlyOverflow)
            return true;
        if (acct.kind !== 'user')
            return false;
        const max = this.limit(acct, 'workspaces');
        const older = await db.workspace.count({
            where: {
                ownerUserId: acct.id,
                deletedAt: null,
                OR: [{ createdAt: { lt: ws.createdAt } }, { createdAt: ws.createdAt, id: { lt: ws.id } }],
            },
        });
        return older < max;
    }
    /** 403 PLAN_READ_ONLY when `canWrite` is false. */
    async assertWritable(db, acct, ws) {
        if (await this.canWrite(db, acct, ws))
            return;
        throw new app_error_1.AppError('PLAN_READ_ONLY', 403, undefined, { workspaceId: ws.id });
    }
    /**
     * Account-level write check (review deviation 1): a restricted company
     * (`readOnlyOverflow`) refuses invites and new teams with the same 403
     * PLAN_READ_ONLY. Personal accounts are checked per workspace instead.
     */
    assertAccountWritable(acct) {
        if (acct.kind === 'user' || !acct.eff.readOnlyOverflow)
            return;
        throw new app_error_1.AppError('PLAN_READ_ONLY', 403, undefined, { accountId: acct.id });
    }
    /** Live workspaces counted against `workspaces` for this account (per
     *  team for 'team'-scope plans, given the team). */
    async workspaceCount(db, acct, teamId) {
        if (acct.kind === 'user') {
            return db.workspace.count({ where: { ownerUserId: acct.id, deletedAt: null } });
        }
        if (acct.kind === 'team' || shared_1.PLANS[acct.eff.limits].scope === 'team') {
            return db.workspace.count({ where: { ownerTeamId: teamId ?? acct.id, deletedAt: null } });
        }
        return db.workspace.count({
            where: { deletedAt: null, ownerTeam: { organizationId: acct.id } },
        });
    }
    /** Serialise workspace-cap checks per billing account (review #9): two
     *  concurrent creates cannot both pass at `max - 1`. Needs a transaction. */
    async lockWorkspaceCap(db, acct) {
        if (!('$executeRaw' in db))
            return;
        await db.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${`ws_cap:${acct.kind}:${acct.id}`}::text))`;
    }
    /** Gate for a new (or moved-in) workspace: shared-workspace feature for
     *  team workspaces, then the `workspaces` cap. Pass the transaction that
     *  also writes the workspace: the per-account lock is held until it commits. */
    async assertCanAddWorkspaceTo(db, target) {
        if ('userId' in target) {
            const acct = await this.forUser(db, target.userId);
            await this.lockWorkspaceCap(db, acct);
            this.assert(acct, 'workspaces', await this.workspaceCount(db, acct));
            return;
        }
        const acct = await this.forTeam(db, target.teamId);
        await this.lockWorkspaceCap(db, acct);
        if (!shared_1.PLANS[acct.eff.limits].sharedWorkspaces) {
            throw this.limitError(acct, 'sharedWorkspaces', 0, 0);
        }
        this.assert(acct, 'workspaces', await this.workspaceCount(db, acct, target.teamId));
    }
    // ─────────────────────────────────────────────────────────
    // Per-team (pre-phase-8) usage, moved from TeamService. Still used by the
    // team invite gate and the per-team billing status.
    // ─────────────────────────────────────────────────────────
    /** Member + pending-invite usage of one team against the seat cap of the
     *  account that bills it (company, or the team for a legacy row), with the
     *  subscription status honoured (review #5). */
    async memberUsage(teamId) {
        const acct = await this.forTeam(db_1.prisma, teamId);
        const [members, pendingInvites] = await Promise.all([
            db_1.prisma.teamMember.count({ where: { teamId } }),
            db_1.prisma.teamInvite.count({
                where: { teamId, acceptedAt: null, expiresAt: { gt: new Date() } },
            }),
        ]);
        return {
            plan: acct.eff.plan,
            limit: this.limit(acct, 'seats'),
            members,
            pendingInvites,
            totalSlotsUsed: members + pendingInvites,
        };
    }
    async workspaceUsage(teamId) {
        const acct = await this.forTeam(db_1.prisma, teamId);
        const workspaces = await this.workspaceCount(db_1.prisma, acct, teamId);
        return {
            plan: acct.eff.plan,
            limit: this.limit(acct, 'workspaces'),
            workspaces,
        };
    }
    /** Throws PLAN_LIMIT_EXCEEDED if a new workspace would push the team
     *  past its workspace cap. */
    async assertCanAddWorkspace(teamId) {
        await this.assertCanAddWorkspaceTo(db_1.prisma, { teamId });
    }
    // ─────────────────────────────────────────────────────────
    // Workspace list (F8-04)
    // ─────────────────────────────────────────────────────────
    /** `account` object of `GET /api/workspaces`. */
    async accountView(userId, personal) {
        const m = await db_1.prisma.organizationMember.findUnique({
            where: { userId },
            select: {
                role: true,
                organization: {
                    select: { id: true, name: true, deletedAt: true, subscription: { select: SUB_SELECT } },
                },
            },
        });
        const out = { personal: view(personal.eff) };
        if (m && !m.organization.deletedAt) {
            const org = this.account('org', m.organization.id, m.organization.subscription ?? null);
            out.company = { id: m.organization.id, name: m.organization.name, role: m.role, ...view(org.eff) };
        }
        return out;
    }
    /** Account of a team-owned workspace row from the list query (no extra
     *  query): its company's subscription, else the team's own. */
    teamAccountFromRow(team) {
        if (team.organizationId) {
            return this.account('org', team.organizationId, team.organization?.subscription ?? null);
        }
        return this.account('team', team.id, team.subscription);
    }
    static SUB_SELECT = SUB_SELECT;
};
exports.EntitlementService = EntitlementService;
exports.EntitlementService = EntitlementService = __decorate([
    (0, common_1.Injectable)()
], EntitlementService);
//# sourceMappingURL=entitlement.service.js.map