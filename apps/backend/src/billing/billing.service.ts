// Team-scoped billing endpoints kept for old desktops (/teams/:id/billing)
// and the webhook signature check. Since F8-02 a team's billing account is
// its company's: checkout and portal go to AccountBillingService, and the
// webhook is handled there (re-fetch, newest fetch wins).

import { Injectable, Optional } from '@nestjs/common';
import type { Stripe } from 'stripe/cjs/stripe.core.js';
import { prisma, AuditAction, SubscriptionStatus } from '@volt/db';
import type { EffectivePlan } from '@volt/shared';

import { AppError } from '../common/app.error';
import { AuditService } from '../audit/audit.service';
import { TeamService } from '../team/team.service';
import { EntitlementService } from '../entitlements/entitlement.service';
import { CompanyService } from '../company/company.service';
import { AccountBillingService } from './account-billing.service';
import { getStripe, getStripeConfig, isBillingConfigured } from './stripe.client';

@Injectable()
export class BillingService {
  private readonly entitlements: EntitlementService;
  private readonly accounts: AccountBillingService;
  private readonly companies: CompanyService;

  constructor(
    private readonly teamService: TeamService,
    private readonly auditService: AuditService,
    @Optional() entitlements?: EntitlementService,
    @Optional() accounts?: AccountBillingService,
    @Optional() companies?: CompanyService,
  ) {
    this.entitlements = entitlements ?? new EntitlementService();
    this.companies = companies ?? new CompanyService(undefined, auditService, this.entitlements);
    this.accounts = accounts ?? new AccountBillingService(this.companies, this.entitlements, auditService);
  }

  /** The team's company, for routing old team billing calls (null before the backfill). */
  private async companyOf(teamId: string): Promise<string | null> {
    const t = await prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
    return t?.organizationId ?? null;
  }

  configured(): boolean {
    return isBillingConfigured();
  }

  /** Old desktops' team billing panel (`/teams/:id/billing`). Any team member
   *  can read it. Review #5: those desktops test `plan === 'PRO'`, so the plan
   *  is reported as PRO while the billing account (the team's company) is on a
   *  paid plan in an active, trial or grace state, FREE otherwise; the seat cap
   *  and usage are the company's (per team for TEAM_LEGACY_* plans). */
  async getStatus(userId: string, teamId: string) {
    await this.teamService.assertMember(userId, teamId);
    const acct = await this.entitlements.forTeam(prisma, teamId);
    const sub =
      acct.kind === 'org'
        ? await prisma.subscription.findUnique({ where: { organizationId: acct.id } })
        : await prisma.subscription.findUnique({ where: { teamId } });
    // Usage is included so the UI can show "3 / 5 members" without a second
    // round-trip. Display only; limits are enforced server-side.
    const perTeam = acct.kind !== 'org' || this.entitlements.seatScope(acct) === 'team';
    const [seats, workspaces] = await Promise.all([
      perTeam ? this.teamSeats(teamId) : this.companies.seatUsage(acct.id),
      this.entitlements.workspaceCount(prisma, acct, teamId),
    ]);
    return {
      plan: legacyPanelPlan(acct.eff),
      status: sub?.status ?? SubscriptionStatus.ACTIVE,
      currentPeriodEnd: sub?.currentPeriodEnd ?? (null as Date | null),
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

  private async teamSeats(teamId: string) {
    const [members, used] = await Promise.all([
      prisma.teamMember.count({ where: { teamId } }),
      this.companies.teamSeatUsage(prisma, teamId),
    ]);
    return { members, guests: 0, pendingInvites: used - members };
  }

  /** Creates a Stripe Checkout Session for the team to upgrade to PRO.
   *  Returns the redirect URL the client should open in a browser. */
  async createCheckoutSession(userId: string, teamId: string, email: string) {
    await this.teamService.assertOwner(userId, teamId);
    // F8-02: old desktops' "Upgrade" buys Business for the team's company
    // (company owner only, 403 COMPANY_ROLE otherwise), monthly, seats in use.
    const orgId = await this.companyOf(teamId);
    if (orgId) {
      return this.accounts.checkout({ id: userId, email }, 'org', orgId, { plan: 'BUSINESS', interval: 'MONTH' });
    }
    const cfg = getStripeConfig();
    if (!cfg.proPriceId) {
      throw new AppError(
        'STRIPE_PRICE_NOT_CONFIGURED',
        503,
        'STRIPE_PRICE_PRO_MONTHLY is not configured on this backend.',
      );
    }

    const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId } });
    const existing = await prisma.subscription.findUnique({ where: { teamId } });
    const customerId = existing?.stripeCustomerId ?? undefined;

    const stripe = getStripe();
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

    await this.auditService.record(teamId, userId, AuditAction.BILLING_CHECKOUT_STARTED, {
      sessionId: session.id,
    });

    return { url: session.url, sessionId: session.id };
  }

  /** Creates a Stripe billing portal session so the customer can manage
   *  their payment method / cancel / view invoices. */
  async createPortalSession(userId: string, teamId: string) {
    await this.teamService.assertOwner(userId, teamId);
    const orgId = await this.companyOf(teamId);
    if (orgId) return this.accounts.portal(userId, 'org', orgId);
    const cfg = getStripeConfig();
    const sub = await prisma.subscription.findUnique({ where: { teamId } });
    if (!sub?.stripeCustomerId) {
      throw new AppError(
        'NO_STRIPE_CUSTOMER',
        404,
        'This team has no Stripe customer yet — start a checkout first.',
      );
    }
    const stripe = getStripe();
    const session = await stripe.billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: `${cfg.appUrl}/billing/return`,
    });
    await this.auditService.record(teamId, userId, AuditAction.BILLING_PORTAL_OPENED, {});
    return { url: session.url };
  }

  // ─────────────────────────────────────────────────────────
  // Webhook handling — invoked from the controller with a verified event.
  // ─────────────────────────────────────────────────────────

  verifyWebhook(rawBody: Buffer, signature: string | undefined): Stripe.Event {
    const cfg = getStripeConfig();
    if (!cfg.webhookSecret) {
      throw new AppError(
        'WEBHOOK_SECRET_NOT_SET',
        503,
        'STRIPE_WEBHOOK_SECRET is not configured.',
      );
    }
    if (!signature) {
      throw new AppError('MISSING_SIGNATURE', 400);
    }
    const stripe = getStripe();
    try {
      return stripe.webhooks.constructEvent(rawBody, signature, cfg.webhookSecret);
    } catch (e) {
      throw new AppError('INVALID_SIGNATURE', 400, (e as Error).message);
    }
  }
}

/** The two plans an old desktop knows (review #5). */
export function legacyPanelPlan(eff: Pick<EffectivePlan, 'plan' | 'state'>): 'PRO' | 'FREE' {
  const paid = eff.plan === 'PRO' || eff.plan === 'BUSINESS' || eff.plan === 'TEAM_LEGACY_PRO';
  return paid && eff.state !== 'restricted' ? 'PRO' : 'FREE';
}
