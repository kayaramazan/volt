// Team-scoped billing endpoints kept for old desktops (/teams/:id/billing)
// and the webhook signature check. Since F8-02 a team's billing account is
// its company's: checkout and portal go to AccountBillingService, and the
// webhook is handled there (re-fetch, newest fetch wins).

import { Injectable, Optional } from '@nestjs/common';
import { prisma, SubscriptionStatus } from '@volt/db';
import type { EffectivePlan } from '@volt/shared';

import { AppError } from '../common/app.error';
import { AuditService } from '../audit/audit.service';
import { TeamService } from '../team/team.service';
import { EntitlementService } from '../entitlements/entitlement.service';
import { CompanyService } from '../company/company.service';
import { AccountBillingService } from './account-billing.service';
import { getPolarConfig, isBillingConfigured, verifyPolarWebhook, type PolarEvent, type WebhookHeaders } from './polar.client';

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

  /** Old desktops' "Upgrade": a checkout for the team's company.
   *  Returns the redirect URL the client should open in a browser. */
  async createCheckoutSession(userId: string, teamId: string, email: string) {
    await this.teamService.assertOwner(userId, teamId);
    // F8-02: buys Business for the team's company (company owner only,
    // 403 COMPANY_ROLE otherwise), monthly, seats in use.
    const orgId = await this.companyOf(teamId);
    // Every team has a company since the F8-01 backfill; one without has no
    // billing account to sell to.
    if (!orgId) throw new AppError('STRIPE_PRICE_NOT_CONFIGURED', 503);
    return this.accounts.checkout({ id: userId, email }, 'org', orgId, { plan: 'BUSINESS', interval: 'MONTH' });
  }

  /** Opens the customer portal (payment method, invoices, cancel) of the team's company. */
  async createPortalSession(userId: string, teamId: string) {
    await this.teamService.assertOwner(userId, teamId);
    const orgId = await this.companyOf(teamId);
    if (!orgId) throw new AppError('NO_STRIPE_CUSTOMER', 404);
    return this.accounts.portal(userId, 'org', orgId);
  }

  // ─────────────────────────────────────────────────────────
  // Webhook handling — invoked from the controller with a verified event.
  // ─────────────────────────────────────────────────────────

  verifyWebhook(rawBody: Buffer, headers: WebhookHeaders): PolarEvent {
    const cfg = getPolarConfig();
    if (!cfg.webhookSecret) {
      throw new AppError('WEBHOOK_SECRET_NOT_SET', 503, 'POLAR_WEBHOOK_SECRET is not configured.');
    }
    return verifyPolarWebhook(rawBody, headers, cfg.webhookSecret);
  }
}

/** The two plans an old desktop knows (review #5). */
export function legacyPanelPlan(eff: Pick<EffectivePlan, 'plan' | 'state'>): 'PRO' | 'FREE' {
  const paid = eff.plan === 'PRO' || eff.plan === 'BUSINESS' || eff.plan === 'TEAM_LEGACY_PRO';
  return paid && eff.state !== 'restricted' ? 'PRO' : 'FREE';
}
