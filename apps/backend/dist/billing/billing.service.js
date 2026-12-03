"use strict";
// Team-scoped billing endpoints kept for old desktops (/teams/:id/billing)
// and the webhook signature check. Since F8-02 a team's billing account is
// its company's: checkout and portal go to AccountBillingService, and the
// webhook is handled there (re-fetch, newest fetch wins).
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
exports.BillingService = void 0;
exports.legacyPanelPlan = legacyPanelPlan;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const app_error_1 = require("../common/app.error");
const audit_service_1 = require("../audit/audit.service");
const team_service_1 = require("../team/team.service");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const company_service_1 = require("../company/company.service");
const account_billing_service_1 = require("./account-billing.service");
const stripe_client_1 = require("./stripe.client");
let BillingService = class BillingService {
    teamService;
    auditService;
    entitlements;
    accounts;
    companies;
    constructor(teamService, auditService, entitlements, accounts, companies) {
        this.teamService = teamService;
        this.auditService = auditService;
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
        this.companies = companies ?? new company_service_1.CompanyService(undefined, auditService, this.entitlements);
        this.accounts = accounts ?? new account_billing_service_1.AccountBillingService(this.companies, this.entitlements, auditService);
    }
    /** The team's company, for routing old team billing calls (null before the backfill). */
    async companyOf(teamId) {
        const t = await db_1.prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
        return t?.organizationId ?? null;
    }
    configured() {
        return (0, stripe_client_1.isBillingConfigured)();
    }
    /** Old desktops' team billing panel (`/teams/:id/billing`). Any team member
     *  can read it. Review #5: those desktops test `plan === 'PRO'`, so the plan
     *  is reported as PRO while the billing account (the team's company) is on a
     *  paid plan in an active, trial or grace state, FREE otherwise; the seat cap
     *  and usage are the company's (per team for TEAM_LEGACY_* plans). */
    async getStatus(userId, teamId) {
        await this.teamService.assertMember(userId, teamId);
        const acct = await this.entitlements.forTeam(db_1.prisma, teamId);
        const sub = acct.kind === 'org'
            ? await db_1.prisma.subscription.findUnique({ where: { organizationId: acct.id } })
            : await db_1.prisma.subscription.findUnique({ where: { teamId } });
        // Usage is included so the UI can show "3 / 5 members" without a second
        // round-trip. Display only; limits are enforced server-side.
        const perTeam = acct.kind !== 'org' || this.entitlements.seatScope(acct) === 'team';
        const [seats, workspaces] = await Promise.all([
            perTeam ? this.teamSeats(teamId) : this.companies.seatUsage(acct.id),
            this.entitlements.workspaceCount(db_1.prisma, acct, teamId),
        ]);
        return {
            plan: legacyPanelPlan(acct.eff),
            status: sub?.status ?? db_1.SubscriptionStatus.ACTIVE,
            currentPeriodEnd: sub?.currentPeriodEnd ?? null,
            cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
            configured: this.configured(),
            usage: {
                members: seats.members + seats.guests,
                pendingInvites: seats.pendingInvites,
                maxMembers: this.entitlements.limit(acct, 'seats'),
                workspaces,
                maxWorkspaces: this.entitlements.limit(acct, 'workspaces'),
            },
        };
    }
    async teamSeats(teamId) {
        const [members, used] = await Promise.all([
            db_1.prisma.teamMember.count({ where: { teamId } }),
            this.companies.teamSeatUsage(db_1.prisma, teamId),
        ]);
        return { members, guests: 0, pendingInvites: used - members };
    }
    /** Creates a Stripe Checkout Session for the team to upgrade to PRO.
     *  Returns the redirect URL the client should open in a browser. */
    async createCheckoutSession(userId, teamId, email) {
        await this.teamService.assertOwner(userId, teamId);
        // F8-02: old desktops' "Upgrade" buys Business for the team's company
        // (company owner only, 403 COMPANY_ROLE otherwise), monthly, seats in use.
        const orgId = await this.companyOf(teamId);
        if (orgId) {
            return this.accounts.checkout({ id: userId, email }, 'org', orgId, { plan: 'BUSINESS', interval: 'MONTH' });
        }
        const cfg = (0, stripe_client_1.getStripeConfig)();
        if (!cfg.proPriceId) {
            throw new app_error_1.AppError('STRIPE_PRICE_NOT_CONFIGURED', 503, 'STRIPE_PRICE_PRO_MONTHLY is not configured on this backend.');
        }
        const team = await db_1.prisma.team.findUniqueOrThrow({ where: { id: teamId } });
        const existing = await db_1.prisma.subscription.findUnique({ where: { teamId } });
        const customerId = existing?.stripeCustomerId ?? undefined;
        const stripe = (0, stripe_client_1.getStripe)();
        const session = await stripe.checkout.sessions.create({
            mode: 'subscription',
            // Re-use the customer if we already have one so payment-method/billing
            // history stays tied to the team.
            customer: customerId,
            customer_email: customerId ? undefined : email,
            line_items: [{ price: cfg.proPriceId, quantity: 1 }],
            // Forward the team id so the webhook can link the subscription to
            // a team without needing additional state.
            client_reference_id: teamId,
            metadata: { teamId, actorUserId: userId },
            subscription_data: { metadata: { teamId } },
            success_url: `${cfg.appUrl}/billing/success?team=${encodeURIComponent(team.name)}`,
            cancel_url: `${cfg.appUrl}/billing/cancel`,
            allow_promotion_codes: true,
        });
        await this.auditService.record(teamId, userId, db_1.AuditAction.BILLING_CHECKOUT_STARTED, {
            sessionId: session.id,
        });
        return { url: session.url, sessionId: session.id };
    }
    /** Creates a Stripe billing portal session so the customer can manage
     *  their payment method / cancel / view invoices. */
    async createPortalSession(userId, teamId) {
        await this.teamService.assertOwner(userId, teamId);
        const orgId = await this.companyOf(teamId);
        if (orgId)
            return this.accounts.portal(userId, 'org', orgId);
        const cfg = (0, stripe_client_1.getStripeConfig)();
        const sub = await db_1.prisma.subscription.findUnique({ where: { teamId } });
        if (!sub?.stripeCustomerId) {
            throw new app_error_1.AppError('NO_STRIPE_CUSTOMER', 404, 'This team has no Stripe customer yet — start a checkout first.');
        }
        const stripe = (0, stripe_client_1.getStripe)();
        const session = await stripe.billingPortal.sessions.create({
            customer: sub.stripeCustomerId,
            return_url: `${cfg.appUrl}/billing/return`,
        });
        await this.auditService.record(teamId, userId, db_1.AuditAction.BILLING_PORTAL_OPENED, {});
        return { url: session.url };
    }
    // ─────────────────────────────────────────────────────────
    // Webhook handling — invoked from the controller with a verified event.
    // ─────────────────────────────────────────────────────────
    verifyWebhook(rawBody, signature) {
        const cfg = (0, stripe_client_1.getStripeConfig)();
        if (!cfg.webhookSecret) {
            throw new app_error_1.AppError('WEBHOOK_SECRET_NOT_SET', 503, 'STRIPE_WEBHOOK_SECRET is not configured.');
        }
        if (!signature) {
            throw new app_error_1.AppError('MISSING_SIGNATURE', 400);
        }
        const stripe = (0, stripe_client_1.getStripe)();
        try {
            return stripe.webhooks.constructEvent(rawBody, signature, cfg.webhookSecret);
        }
        catch (e) {
            throw new app_error_1.AppError('INVALID_SIGNATURE', 400, e.message);
        }
    }
};
exports.BillingService = BillingService;
exports.BillingService = BillingService = __decorate([
    (0, common_1.Injectable)(),
    __param(2, (0, common_1.Optional)()),
    __param(3, (0, common_1.Optional)()),
    __param(4, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [team_service_1.TeamService,
        audit_service_1.AuditService,
        entitlement_service_1.EntitlementService,
        account_billing_service_1.AccountBillingService,
        company_service_1.CompanyService])
], BillingService);
/** The two plans an old desktop knows (review #5). */
function legacyPanelPlan(eff) {
    const paid = eff.plan === 'PRO' || eff.plan === 'BUSINESS' || eff.plan === 'TEAM_LEGACY_PRO';
    return paid && eff.state !== 'restricted' ? 'PRO' : 'FREE';
}
//# sourceMappingURL=billing.service.js.map