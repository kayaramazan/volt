// F8-02: billing accounts (a user XOR a company). Local trial (no card, no
// Stripe call), Checkout and portal through the existing stripe.client,
// seats, refresh, and the webhook sync: every event re-fetches the Stripe
// subscription and the newest fetch wins (stripe_synced_at), so redelivered
// or out-of-order events are harmless without an event table. Trial and
// grace expiry are evaluated at read time; there is no timer.
import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Stripe } from 'stripe/cjs/stripe.core.js';
import {
  prisma,
  Prisma,
  AuditAction,
  OrgRole,
  SubscriptionStatus,
  type PlanTier,
} from '@volt/db';
import { PLAN_GRACE_DAYS } from '@volt/shared';

import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { AuditService } from '../audit/audit.service';
import { CompanyService } from '../company/company.service';
import { AccountNotifier } from '../company/account-notifier';
import { EntitlementService } from '../entitlements/entitlement.service';
import {
  accountOf,
  accountWhere,
  paidPlanFor,
  summarize,
  trialFields,
  hasLiveStripeSubscription,
  type AccountRef,
} from './account';
import { getStripe, getStripeConfig, isBillingConfigured, webAppUrl } from './stripe.client';

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;
/** Stripe Checkout needs `subscription_data.trial_end` at least 48 h ahead. */
const MIN_CHECKOUT_TRIAL_MS = 48 * 60 * 60 * 1000;
/** setSeats: Stripe request timeout, below the transaction that holds the seat lock. */
const STRIPE_SEATS_TIMEOUT_MS = 10_000;
const SEATS_TX_TIMEOUT_MS = 30_000;
const LIVE: ReadonlySet<SubscriptionStatus> = new Set([SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING]);
const LAPSED_PAID: ReadonlySet<SubscriptionStatus> = new Set([
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.UNPAID,
  SubscriptionStatus.CANCELED,
  SubscriptionStatus.PAUSED,
]);
const UNPAID_START: ReadonlySet<SubscriptionStatus> = new Set([
  SubscriptionStatus.INCOMPLETE,
  SubscriptionStatus.INCOMPLETE_EXPIRED,
]);

export interface CheckoutInput {
  plan: 'PRO' | 'BUSINESS';
  interval: 'MONTH' | 'YEAR';
  seats?: number;
}


export function mapStripeStatus(s: Stripe.Subscription.Status): SubscriptionStatus {
  switch (s) {
    case 'active':
      return SubscriptionStatus.ACTIVE;
    case 'trialing':
      return SubscriptionStatus.TRIALING;
    case 'past_due':
      return SubscriptionStatus.PAST_DUE;
    case 'canceled':
      return SubscriptionStatus.CANCELED;
    case 'incomplete':
      return SubscriptionStatus.INCOMPLETE;
    case 'incomplete_expired':
      return SubscriptionStatus.INCOMPLETE_EXPIRED;
    case 'unpaid':
      return SubscriptionStatus.UNPAID;
    case 'paused':
      return SubscriptionStatus.PAUSED;
    default:
      return SubscriptionStatus.INCOMPLETE;
  }
}

/**
 * When a seat change takes effect. Increase: usable now, invoiced prorated
 * now. Decrease: the cap drops now, the lower price applies from renewal,
 * no refund. No change: nothing.
 */
export function seatChangeTerms(from: number, to: number, periodEnd: Date | string | null) {
  const renewal = periodEnd ? new Date(periodEnd).toISOString() : null;
  if (to > from) return { from, to, seatsAdded: 'now' as const, seatsReleased: null, billedFrom: 'now' as const, refund: false };
  if (to < from) return { from, to, seatsAdded: null, seatsReleased: 'now' as const, billedFrom: renewal, refund: false };
  return { from, to, seatsAdded: null, seatsReleased: null, billedFrom: null, refund: false };
}

/**
 * Does the fetched subscription prove a charge went through? ACTIVE does.
 * So does a lapsed one (past_due, unpaid, canceled, paused) that never had a
 * trial (QA D8: our first fetch may already be lapsed): without a trial the
 * first invoice is charged at once and a failed one stays `incomplete`. A
 * lapse after a trial (Stripe `trial_end`, or this subscription was last seen
 * trialing) may be a declined first charge, so it does not.
 */
export function provesPayment(
  status: SubscriptionStatus,
  trialEnd: number | null | undefined,
  wasTrialing = false,
): boolean {
  if (status === SubscriptionStatus.ACTIVE) return true;
  return LAPSED_PAID.has(status) && !trialEnd && !wasTrialing;
}

const idOf = (v: string | { id: string } | null | undefined): string | null =>
  v == null ? null : typeof v === 'string' ? v : v.id;

/** Account named in Stripe metadata we set at checkout (`accountKind`, `accountId`). */
function accountFromMetadata(md: Stripe.Metadata | null | undefined): AccountRef | null {
  const kind = md?.accountKind;
  const id = md?.accountId;
  if ((kind === 'user' || kind === 'org') && id && /^[0-9a-f-]{36}$/i.test(id)) return { kind, id };
  return null;
}

@Injectable()
export class AccountBillingService {
  private readonly log = new Logger('AccountBilling');
  /** POST .../refresh: 5 per account per minute (bounded, no timer). */
  readonly refreshLimiter = new FixedWindowLimiter({ max: 5, windowMs: 60_000, maxKeys: 5_000 });

  /** Companies with a seat change in flight (second review should-fix 3):
   *  a second request is refused before it opens a transaction, so double
   *  clicks or retries cannot pile up pool connections on the seat lock.
   *  Bounded by concurrent requests; entries are removed in `finally`. */
  private readonly seatChangesInFlight = new Set<string>();

  private readonly companies: CompanyService;
  private readonly entitlements: EntitlementService;
  private readonly audit: AuditService;
  private readonly notifier: AccountNotifier;
  /** Injectable clock: tests drive out-of-order fetches with it. */
  now: () => Date = () => new Date();

  constructor(
    @Optional() companies?: CompanyService,
    @Optional() entitlements?: EntitlementService,
    @Optional() audit?: AuditService,
    @Optional() notifier?: AccountNotifier,
  ) {
    this.notifier = notifier ?? new AccountNotifier();
    this.entitlements = entitlements ?? new EntitlementService();
    this.audit = audit ?? new AuditService();
    this.companies = companies ?? new CompanyService(undefined, this.audit, this.entitlements, this.notifier);
  }

  // ─────────────────────────────────────────────────────────
  // Access
  // ─────────────────────────────────────────────────────────

  /** `kind/id` from the route. A user account is always the caller's own ('me' or their id). */
  async resolve(userId: string, kind: string, id: string): Promise<{ acct: AccountRef; role: OrgRole | null }> {
    if (kind === 'user') {
      if (id !== 'me' && id !== userId) throw new AppError('NOT_COMPANY_MEMBER', 404);
      return { acct: { kind: 'user', id: userId }, role: null };
    }
    if (kind === 'org') {
      const m = await this.companies.membership(userId, id);
      // Billing is for owners (manage) and admins (read). Members: 403.
      if (m.role === OrgRole.MEMBER) throw new AppError('COMPANY_ROLE', 403);
      return { acct: { kind: 'org', id }, role: m.role };
    }
    throw new AppError('VALIDATION_ERROR', 400, 'kind must be user or org.');
  }

  private assertManage(role: OrgRole | null, acct: AccountRef) {
    if (acct.kind === 'org' && role !== OrgRole.OWNER) {
      throw new AppError('COMPANY_ROLE', 403, 'Only the company owner can change billing.');
    }
  }

  private sub(acct: AccountRef, db: Tx | typeof prisma = prisma) {
    return db.subscription.findUnique({ where: accountWhere(acct) });
  }

  // ─────────────────────────────────────────────────────────
  // Read
  // ─────────────────────────────────────────────────────────

  /** GET /billing/:kind/:id */
  async status(userId: string, kind: string, id: string) {
    const { acct, role } = await this.resolve(userId, kind, id);
    return this.statusOf(acct, role);
  }

  private async statusOf(acct: AccountRef, role: OrgRole | null) {
    const sub = await this.sub(acct);
    const s = summarize(sub, this.now());
    const account = acct.kind === 'user'
      ? await this.entitlements.forUser(prisma, acct.id)
      : await this.entitlements.forOrg(prisma, acct.id);
    const seatsMax = this.entitlements.limit(account, 'seats');
    const seats = acct.kind === 'org'
      ? { used: (await this.companies.seatUsage(acct.id)).used, max: Number.isFinite(seatsMax) ? seatsMax : null }
      : null;
    const canManage = acct.kind === 'user' || role === OrgRole.OWNER;
    return {
      account: acct,
      ...s,
      seatsInUse: seats,
      configured: isBillingConfigured(),
      canManage,
      // A personal account can start the 7-day Pro trial once; companies get it at creation.
      canStartTrial: acct.kind === 'user' && !s.trialUsed && !hasLiveStripeSubscription(sub),
      intervals: {
        MONTH: !!this.entitlements.priceIdFor(paidPlanFor(acct.kind), 'MONTH'),
        YEAR: !!this.entitlements.priceIdFor(paidPlanFor(acct.kind), 'YEAR'),
      },
    };
  }

  // ─────────────────────────────────────────────────────────
  // Trial (local: no card, no Stripe call, once per account)
  // ─────────────────────────────────────────────────────────

  /** POST /billing/user/me/trial */
  async startUserTrial(userId: string) {
    const acct: AccountRef = { kind: 'user', id: userId };
    const now = this.now();
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`billing:user:${userId}`}::text))`;
        const sub = await this.sub(acct, tx);
        if (sub?.trialUsedAt || hasLiveStripeSubscription(sub)) throw new AppError('TRIAL_ALREADY_USED', 409);
        const fields = trialFields('user', now);
        if (sub) await tx.subscription.update({ where: { id: sub.id }, data: fields });
        else await tx.subscription.create({ data: { userId, ...fields } });
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new AppError('TRIAL_ALREADY_USED', 409);
      }
      throw e;
    }
    await this.notify(acct);
    return this.statusOf(acct, null);
  }

  // ─────────────────────────────────────────────────────────
  // Checkout, portal, seats, refresh
  // ─────────────────────────────────────────────────────────

  /** POST /billing/:kind/:id/checkout — Pro for a person, Business (per seat) for a company. */
  async checkout(user: { id: string; email: string }, kind: string, id: string, input: CheckoutInput) {
    const { acct, role } = await this.resolve(user.id, kind, id);
    this.assertManage(role, acct);
    if (input.plan !== paidPlanFor(acct.kind)) {
      throw new AppError('VALIDATION_ERROR', 400, `This account can buy ${paidPlanFor(acct.kind)} only.`);
    }
    const priceId = this.entitlements.priceIdFor(input.plan as PlanTier, input.interval);
    if (!priceId) throw new AppError('STRIPE_PRICE_NOT_CONFIGURED', 503);
    getStripeConfig(); // 503 STRIPE_NOT_CONFIGURED when billing is off

    const sub = await this.sub(acct);
    if (hasLiveStripeSubscription(sub)) {
      // One Stripe subscription per account: changes go through the portal.
      throw new AppError('SUBSCRIPTION_ACTIVE', 409, 'This account already has a subscription. Manage it in the portal.');
    }
    let quantity = 1;
    if (acct.kind === 'org') {
      const used = (await this.companies.seatUsage(acct.id)).used;
      quantity = input.seats ?? used;
      if (quantity < used) throw new AppError('SEATS_BELOW_USED', 409, undefined, { used });
    }
    const now = this.now();
    const trialEnd =
      sub?.trialEndsAt && sub.trialEndsAt.getTime() - now.getTime() >= MIN_CHECKOUT_TRIAL_MS
        ? Math.floor(sub.trialEndsAt.getTime() / 1000)
        : undefined;
    const metadata = { accountKind: acct.kind, accountId: acct.id };
    const base = `${webAppUrl()}/account/billing/`;
    const session = await getStripe().checkout.sessions.create({
      mode: 'subscription',
      customer: sub?.stripeCustomerId ?? undefined,
      customer_email: sub?.stripeCustomerId ? undefined : user.email,
      line_items: [{ price: priceId, quantity }],
      client_reference_id: `${acct.kind}:${acct.id}`,
      metadata,
      // A trial bought early is not charged before the local trial ends.
      subscription_data: { metadata, ...(trialEnd ? { trial_end: trialEnd } : {}) },
      success_url: `${base}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}?checkout=cancel`,
      allow_promotion_codes: true,
    });
    if (acct.kind === 'org') {
      await prisma.$transaction((tx) =>
        this.auditOrg(tx, acct.id, user.id, AuditAction.BILLING_CHECKOUT_STARTED, {
          sessionId: session.id,
          plan: input.plan,
          interval: input.interval,
          seats: quantity,
        }),
      );
    }
    return { url: session.url, sessionId: session.id, chargedAt: trialEnd ? new Date(trialEnd * 1000) : null };
  }

  /** POST /billing/:kind/:id/portal — payment method, invoices, cancel, interval. */
  async portal(userId: string, kind: string, id: string) {
    const { acct, role } = await this.resolve(userId, kind, id);
    this.assertManage(role, acct);
    const sub = await this.sub(acct);
    if (!sub?.stripeCustomerId) throw new AppError('NO_STRIPE_CUSTOMER', 404);
    const session = await getStripe().billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: `${webAppUrl()}/account/billing/`,
    });
    if (acct.kind === 'org') {
      await prisma.$transaction((tx) => this.auditOrg(tx, acct.id, userId, AuditAction.BILLING_PORTAL_OPENED, {}));
    }
    return { url: session.url };
  }

  /**
   * POST /billing/org/:id/seats — owner only. Refuses `quantity < used`
   * before calling Stripe. Added seats are invoiced prorated at once; removed
   * seats are not refunded (user decision 2). The response says when the
   * change takes effect (review deviation 2): a decrease lowers the cap now
   * (`seatsReleased: 'now'`) and the bill from renewal (`billedFrom`), no refund.
   */
  async setSeats(userId: string, kind: string, id: string, quantity: number) {
    const { acct, role } = await this.resolve(userId, kind, id);
    if (acct.kind !== 'org') throw new AppError('VALIDATION_ERROR', 400, 'Seats belong to company accounts.');
    this.assertManage(role, acct);
    const used = (await this.companies.seatUsage(acct.id)).used;
    if (quantity < used) throw new AppError('SEATS_BELOW_USED', 409, undefined, { used });
    const sub = await this.sub(acct);
    if (!sub?.stripeSubscriptionId || !hasLiveStripeSubscription(sub)) throw new AppError('NO_STRIPE_SUBSCRIPTION', 409);
    const stripe = getStripe();
    const current = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId);
    const item = current.items.data[0];
    if (!item) throw new AppError('NO_STRIPE_SUBSCRIPTION', 409);
    const from = item.quantity ?? sub.seats;
    if (quantity !== from) {
      if (this.seatChangesInFlight.has(acct.id)) {
        throw new AppError('RATE_LIMITED', 409, 'A seat change is already in progress.');
      }
      this.seatChangesInFlight.add(acct.id);
      try {
        await this.applySeats(acct, sub, item.id, from, quantity, userId);
      } finally {
        this.seatChangesInFlight.delete(acct.id);
      }
    }
    const status = await this.statusOf(acct, role);
    return { ...status, seatChange: seatChangeTerms(from, quantity, status.currentPeriodEnd) };
  }

  private async applySeats(
    acct: AccountRef,
    sub: { id: string; stripeSubscriptionId: string | null; stripeSyncedAt: Date | null },
    itemId: string,
    from: number,
    quantity: number,
    userId: string,
  ) {
    const stripe = getStripe();
    const subId = sub.stripeSubscriptionId!;
    // QA D4: the seat lock is held across the used check, the Stripe update
    // and the local cap, so an invite cannot land between check and cap.
    // One network call under the lock; owner-only and rare.
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_seats:${acct.id}`}::text))`;
        const usedNow = (await this.companies.seatUsage(acct.id, tx)).used;
        if (quantity < usedNow) throw new AppError('SEATS_BELOW_USED', 409, undefined, { used: usedNow });
        // 10 s without retries, inside the 30 s transaction. The key makes a
        // retry after a timeout a no-op in Stripe (no second invoice); the
        // last sync time keeps a later identical change from matching it.
        await stripe.subscriptions.update(
          subId,
          {
            items: [{ id: itemId, quantity }],
            proration_behavior: quantity > from ? 'always_invoice' : 'none',
          },
          {
            timeout: STRIPE_SEATS_TIMEOUT_MS,
            maxNetworkRetries: 0,
            idempotencyKey: `seats:${acct.id}:${from}->${quantity}:${sub.stripeSyncedAt?.getTime() ?? 0}`,
          },
        );
        await tx.subscription.update({ where: { id: sub.id }, data: { seats: quantity } });
      },
      { timeout: SEATS_TX_TIMEOUT_MS },
    );
    await this.syncSubscription(subId, acct, {
      actorId: userId,
      extra: { action: AuditAction.SEATS_CHANGED, metadata: { from, to: quantity } },
    });
    await this.notify(acct);
  }

  /**
   * POST /billing/:kind/:id/refresh {sessionId?} — the web return page calls
   * it once, so a late webhook never shows a paid user as Free. Same fetch as
   * the webhook. Rate-limited per account.
   */
  async refresh(userId: string, kind: string, id: string, sessionId?: string) {
    const { acct, role } = await this.resolve(userId, kind, id);
    const key = `${acct.kind}:${acct.id}`;
    if (!this.refreshLimiter.hit(key).allowed) throw new AppError('RATE_LIMITED', 429);
    const stripe = getStripe();
    let subId: string | null = null;
    if (sessionId) {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const owner = accountFromMetadata(session.metadata);
      if (!owner || owner.kind !== acct.kind || owner.id !== acct.id) throw new AppError('NOT_COMPANY_MEMBER', 404);
      subId = idOf(session.subscription);
      if (subId) await this.syncSubscription(subId, acct, { customerId: idOf(session.customer) });
    } else {
      subId = (await this.sub(acct))?.stripeSubscriptionId ?? null;
      if (subId) await this.syncSubscription(subId, acct);
    }
    return this.statusOf(acct, role);
  }

  // ─────────────────────────────────────────────────────────
  // Webhook
  // ─────────────────────────────────────────────────────────

  /** Every subscription, checkout and invoice event re-fetches the subscription; the payload is not used. */
  async handleEvent(event: Stripe.Event): Promise<void> {
    const obj = event.data.object as unknown as Record<string, unknown>;
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = obj as unknown as Stripe.Checkout.Session;
        const subId = idOf(session.subscription);
        if (!subId) return;
        await this.syncSubscription(subId, accountFromMetadata(session.metadata) ?? (await this.legacyHint(session.metadata)), {
          customerId: idOf(session.customer),
        });
        return;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
      case 'customer.subscription.paused':
      case 'customer.subscription.resumed': {
        const sub = obj as unknown as Stripe.Subscription;
        await this.syncSubscription(sub.id, accountFromMetadata(sub.metadata) ?? (await this.legacyHint(sub.metadata)));
        return;
      }
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const inv = obj as { subscription?: string | { id: string } | null; parent?: { subscription_details?: { subscription?: string | { id: string } } } };
        const subId = idOf(inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null);
        if (subId) await this.syncSubscription(subId, null);
        return;
      }
      default:
        this.log.debug(`unhandled Stripe event ${event.type}`);
    }
  }

  /** Pre-phase-8 checkouts carried `teamId`: bill the team's company. */
  private async legacyHint(md: Stripe.Metadata | null | undefined): Promise<AccountRef | null> {
    const teamId = md?.teamId;
    if (!teamId || !/^[0-9a-f-]{36}$/i.test(teamId)) return null;
    const team = await prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
    return team?.organizationId ? { kind: 'org', id: team.organizationId } : null;
  }

  /**
   * Fetch the subscription from Stripe and write it to its account row,
   * unless a newer fetch already wrote it (`stripe_synced_at`). Plan and
   * interval come from the price id; seats from the item quantity.
   * `graceUntil` is set once when the account leaves active|trialing and
   * cleared when it is live again. Returns false when nothing was written.
   */
  async syncSubscription(
    subId: string,
    hint: AccountRef | null,
    opts: {
      customerId?: string | null;
      actorId?: string | null;
      extra?: { action: AuditAction; metadata: Prisma.InputJsonValue };
    } = {},
  ): Promise<boolean> {
    // QA D3: order writes by when the fetch started, not when it returned: a
    // slow response carrying older state loses to a later-started fetch.
    const fetchedAt = this.now();
    const remote = await getStripe().subscriptions.retrieve(subId);
    const customerId = idOf(remote.customer) ?? opts.customerId ?? null;
    const hintAcct = accountFromMetadata(remote.metadata) ?? hint;

    const result = await prisma.$transaction(async (tx) => {
      let row = await tx.subscription.findUnique({ where: { stripeSubscriptionId: subId } });
      if (!row && hintAcct) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`billing:${hintAcct.kind}:${hintAcct.id}`}::text))`;
        row = await tx.subscription.findUnique({ where: accountWhere(hintAcct) });
        // QA D2: metadata naming an account that does not exist is
        // acknowledged (logged), not a 500 that Stripe retries for days.
        if (!row && (await this.accountExists(tx, hintAcct))) {
          row = await tx.subscription.create({ data: { ...accountWhere(hintAcct) } });
        }
      }
      if (!row && customerId) {
        row = await tx.subscription.findFirst({
          where: { stripeCustomerId: customerId, OR: [{ userId: { not: null } }, { organizationId: { not: null } }] },
        });
      }
      if (!row) {
        this.log.warn(`Stripe subscription ${subId} matches no account`);
        return null;
      }
      const acct = accountOf(row);
      const status = mapStripeStatus(remote.status);
      // Review #6: a subscription whose first payment never went through is
      // not a paid plan and not a lapse. Write nothing (plan, state, ids and
      // grace stay as they were); `updated` to active writes it later.
      if (UNPAID_START.has(status)) return null;
      // An account switches to another Stripe subscription only when its
      // current one is over; a late event for an old one never wins.
      if (row.stripeSubscriptionId && row.stripeSubscriptionId !== subId) {
        const currentOver = !hasLiveStripeSubscription(row);
        if (!currentOver || !LIVE.has(status)) return null;
      }

      const item = remote.items?.data?.[0];
      const mapped = item?.price?.id && acct ? this.entitlements.planFromPriceId(item.price.id, acct.kind) : null;
      if (item?.price?.id && !mapped) this.log.warn(`unknown Stripe price ${item.price.id}; plan kept`);
      const plan = mapped?.plan ?? row.plan;
      const interval = mapped?.interval ?? row.interval;
      const live = LIVE.has(status);
      const graceUntil = live ? null : row.graceUntil ?? new Date(fetchedAt.getTime() + PLAN_GRACE_DAYS * DAY_MS);
      const periodEndUnix = item?.current_period_end ?? (remote as unknown as { current_period_end?: number }).current_period_end ?? null;
      const data = {
        plan,
        interval,
        status,
        seats: acct?.kind === 'org' ? item?.quantity ?? row.seats : 1,
        stripeCustomerId: customerId ?? row.stripeCustomerId,
        stripeSubscriptionId: subId,
        stripePriceId: item?.price?.id ?? row.stripePriceId,
        currentPeriodEnd: periodEndUnix ? new Date(periodEndUnix * 1000) : row.currentPeriodEnd,
        cancelAtPeriodEnd: !!remote.cancel_at_period_end,
        trialEndsAt: status === SubscriptionStatus.TRIALING && remote.trial_end ? new Date(remote.trial_end * 1000) : row.trialEndsAt,
        graceUntil,
        // Second review must-fix 1: set once when a charge went through
        // (ACTIVE), never cleared. TRIALING and past_due after a trial are not paid.
        everPaidAt:
          row.everPaidAt ??
          (provesPayment(status, remote.trial_end, row.stripeSubscriptionId === subId && row.status === SubscriptionStatus.TRIALING)
            ? fetchedAt
            : null),
        stripeSyncedAt: fetchedAt,
      };
      const written = await tx.subscription.updateMany({
        where: { id: row.id, OR: [{ stripeSyncedAt: null }, { stripeSyncedAt: { lt: fetchedAt } }] },
        data,
      });
      if (written.count !== 1) return null; // a newer fetch already wrote this row

      const changed = row.plan !== plan || row.status !== status || row.seats !== data.seats || row.cancelAtPeriodEnd !== data.cancelAtPeriodEnd;
      if (acct?.kind === 'org') {
        if (opts.extra) await this.auditOrg(tx, acct.id, opts.actorId ?? null, opts.extra.action, opts.extra.metadata);
        if (row.plan !== plan || row.status !== status) {
          await this.auditOrg(tx, acct.id, opts.actorId ?? null, AuditAction.PLAN_STATE_CHANGED, {
            fromPlan: row.plan,
            toPlan: plan,
            fromStatus: row.status,
            toStatus: status,
            subscriptionId: subId,
          });
        }
      }
      return { acct, changed };
    });
    if (result?.changed && result.acct) await this.notify(result.acct);
    return !!result;
  }

  // ─────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────

  private async accountExists(tx: Tx, acct: AccountRef): Promise<boolean> {
    return acct.kind === 'user'
      ? (await tx.user.count({ where: { id: acct.id } })) > 0
      : (await tx.organization.count({ where: { id: acct.id } })) > 0;
  }

  private async auditOrg(tx: Tx, orgId: string, actorId: string | null, action: AuditAction, metadata: Prisma.InputJsonValue) {
    const acct = await this.entitlements.forOrg(tx, orgId);
    await this.audit.recordOrg(tx, { organizationId: orgId, actorId, action, metadata }, this.entitlements.auditRetentionDays(acct));
  }

  /** After commit: SSE `account` event for the account's open workspaces. */
  private async notify(acct: AccountRef) {
    await this.notifier.notify(acct.kind === 'user' ? { userId: acct.id } : { organizationId: acct.id });
  }
}

