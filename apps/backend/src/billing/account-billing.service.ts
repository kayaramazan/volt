// F8-02: billing accounts (a user XOR a company). Local trial (no card, no
// Polar call), checkout and customer portal through polar.client, seats,
// refresh, and the webhook sync: every event re-fetches the Polar
// subscription and the newest fetch wins (billing_synced_at), so redelivered
// or out-of-order events are harmless without an event table. Trial and
// grace expiry are evaluated at read time; there is no timer.
import { Injectable, Logger, Optional } from '@nestjs/common';
import { prisma, Prisma, AuditAction, OrgRole, SubscriptionStatus, PlanTier } from '@volt/db';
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
  hasLiveSubscription,
  type AccountRef,
} from './account';
import {
  getPolar,
  getPolarConfig,
  isBillingConfigured,
  webAppUrl,
  type PolarEvent,
  type PolarSubscription,
} from './polar.client';

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;
/** setSeats: Polar request timeout, below the transaction that holds the seat lock. */
const POLAR_SEATS_TIMEOUT_MS = 10_000;
const SEATS_TX_TIMEOUT_MS = 30_000;
const LIVE: ReadonlySet<SubscriptionStatus> = new Set([
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.TRIALING,
]);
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

export function mapPolarStatus(s: string): SubscriptionStatus {
  switch (s) {
    case 'active':
      return SubscriptionStatus.ACTIVE;
    case 'trialing':
      return SubscriptionStatus.TRIALING;
    case 'past_due':
      return SubscriptionStatus.PAST_DUE;
    // `trial_ended` is a trial that ended with no payment method (card-less
    // trials, which we do not sell): over, and the account may check out again.
    case 'canceled':
    case 'trial_ended':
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

/** Seats an account may use now: a decrease scheduled for renewal already counts. */
/**
 * Polar's answers to a subscription change that are about the subscription,
 * not about our request: 402 the charge for added seats failed, 403 it is
 * cancelled or not active, 409 another change is still being applied.
 */
const SEAT_REFUSALS: Record<number, string> = { 402: 'payment', 403: 'inactive', 409: 'locked' };

export async function refusedSeats<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const reason =
      e instanceof Error && 'status' in e
        ? SEAT_REFUSALS[(e as { status: number }).status]
        : undefined;
    if (!reason) throw e;
    throw new AppError('SEATS_CHANGE_REFUSED', 409, undefined, { reason });
  }
}

/** Polar statuses of a subscription that no longer bills or grants. */
const ENDED = new Set(['canceled', 'incomplete_expired', 'trial_ended']);

export function effectiveSeats(
  remote: Pick<PolarSubscription, 'seats' | 'pending_update'>,
): number | null {
  return remote.pending_update?.seats ?? remote.seats ?? null;
}

/** Whole days of trial to give at checkout so the charge is not before the local trial end. */
export function checkoutTrialDays(trialEndsAt: Date | null | undefined, now: Date): number | null {
  if (!trialEndsAt) return null;
  const left = trialEndsAt.getTime() - now.getTime();
  return left > 0 ? Math.ceil(left / DAY_MS) : null;
}

/**
 * When a seat change takes effect. Increase: usable now, invoiced prorated
 * now. Decrease: the cap drops now, the lower price applies from renewal,
 * no refund or credit. No change: nothing.
 */
export function seatChangeTerms(from: number, to: number, periodEnd: Date | string | null) {
  const renewal = periodEnd ? new Date(periodEnd).toISOString() : null;
  if (to > from)
    return {
      from,
      to,
      seatsAdded: 'now' as const,
      seatsReleased: null,
      billedFrom: 'now' as const,
      refund: false,
    };
  if (to < from)
    return {
      from,
      to,
      seatsAdded: null,
      seatsReleased: 'now' as const,
      billedFrom: renewal,
      refund: false,
    };
  return { from, to, seatsAdded: null, seatsReleased: null, billedFrom: null, refund: false };
}

/**
 * Does the fetched subscription prove a charge went through? ACTIVE does.
 * So does a lapsed one (past_due, unpaid, canceled, paused) that never had a
 * trial (QA D8: our first fetch may already be lapsed): without a trial the
 * first invoice is charged at once and a failed one stays `incomplete`. A
 * lapse after a trial (Polar `trial_end`, or this subscription was last seen
 * trialing) may be a declined first charge, so it does not.
 */
export function provesPayment(
  status: SubscriptionStatus,
  trialEnd: string | number | null | undefined,
  wasTrialing = false,
): boolean {
  if (status === SubscriptionStatus.ACTIVE) return true;
  return LAPSED_PAID.has(status) && !trialEnd && !wasTrialing;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const dateOf = (v: string | null | undefined): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Account named in the metadata we set at checkout (`accountKind`, `accountId`);
 *  Polar copies checkout metadata to the subscription and its orders. */
function accountFromMetadata(md: unknown): AccountRef | null {
  const m = (md ?? {}) as Record<string, unknown>;
  const kind = m.accountKind;
  const id = m.accountId;
  if ((kind === 'user' || kind === 'org') && typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id))
    return { kind, id };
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
    this.companies =
      companies ?? new CompanyService(undefined, this.audit, this.entitlements, this.notifier);
  }

  // ─────────────────────────────────────────────────────────
  // Access
  // ─────────────────────────────────────────────────────────

  /** `kind/id` from the route. A user account is always the caller's own ('me' or their id). */
  async resolve(
    userId: string,
    kind: string,
    id: string,
  ): Promise<{ acct: AccountRef; role: OrgRole | null }> {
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
    const account =
      acct.kind === 'user'
        ? await this.entitlements.forUser(prisma, acct.id)
        : await this.entitlements.forOrg(prisma, acct.id);
    const seatsMax = this.entitlements.limit(account, 'seats');
    const seats =
      acct.kind === 'org'
        ? {
            used: (await this.companies.seatUsage(acct.id)).used,
            max: Number.isFinite(seatsMax) ? seatsMax : null,
          }
        : null;
    const canManage = acct.kind === 'user' || role === OrgRole.OWNER;
    return {
      account: acct,
      ...s,
      seatsInUse: seats,
      configured: isBillingConfigured(),
      canManage,
      // A personal account can start the 7-day Pro trial once; companies get it at creation.
      canStartTrial: acct.kind === 'user' && !s.trialUsed && !hasLiveSubscription(sub),
      intervals: {
        MONTH: !!this.entitlements.priceIdFor(paidPlanFor(acct.kind), 'MONTH'),
        YEAR: !!this.entitlements.priceIdFor(paidPlanFor(acct.kind), 'YEAR'),
      },
    };
  }

  // ─────────────────────────────────────────────────────────
  // Trial (local: no card, no Polar call, once per account)
  // ─────────────────────────────────────────────────────────

  /** POST /billing/user/me/trial */
  async startUserTrial(userId: string) {
    const acct: AccountRef = { kind: 'user', id: userId };
    const now = this.now();
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`billing:user:${userId}`}::text))`;
        const sub = await this.sub(acct, tx);
        if (sub?.trialUsedAt || hasLiveSubscription(sub))
          throw new AppError('TRIAL_ALREADY_USED', 409);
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
  async checkout(
    user: { id: string; email: string },
    kind: string,
    id: string,
    input: CheckoutInput,
  ) {
    const { acct, role } = await this.resolve(user.id, kind, id);
    this.assertManage(role, acct);
    if (input.plan !== paidPlanFor(acct.kind)) {
      throw new AppError(
        'VALIDATION_ERROR',
        400,
        `This account can buy ${paidPlanFor(acct.kind)} only.`,
      );
    }
    const priceId = this.entitlements.priceIdFor(input.plan as PlanTier, input.interval);
    if (!priceId) throw new AppError('STRIPE_PRICE_NOT_CONFIGURED', 503);
    getPolarConfig(); // 503 STRIPE_NOT_CONFIGURED when billing is off

    const sub = await this.sub(acct);
    if (hasLiveSubscription(sub)) {
      // One Polar subscription per account: changes go through the portal.
      throw new AppError(
        'SUBSCRIPTION_ACTIVE',
        409,
        'This account already has a subscription. Manage it in the portal.',
      );
    }
    let seats: { seats: number; min_seats: number } | undefined;
    if (acct.kind === 'org') {
      const used = (await this.companies.seatUsage(acct.id)).used;
      const wanted = input.seats ?? used;
      if (wanted < used) throw new AppError('SEATS_BELOW_USED', 409, undefined, { used });
      // The buyer can change the count on Polar's checkout page: never below the seats in use.
      seats = { seats: wanted, min_seats: used };
    }
    const now = this.now();
    // A plan bought during the local trial is not charged before that trial ends.
    const trialDays = checkoutTrialDays(sub?.trialEndsAt, now);
    const base = `${webAppUrl()}/account/billing/`;
    const session = await getPolar().checkouts.create({
      products: [priceId],
      // One Polar customer per billing account. A returning account keeps its customer.
      ...(sub?.billingCustomerId
        ? { customer_id: sub.billingCustomerId }
        : { external_customer_id: `${acct.kind}:${acct.id}`, customer_email: user.email }),
      // Copied by Polar to the subscription: how a webhook finds the account.
      metadata: { accountKind: acct.kind, accountId: acct.id },
      ...(seats ?? {}),
      // The local trial is the only trial: never the product's own.
      ...(trialDays
        ? { trial_interval: 'day' as const, trial_interval_count: trialDays }
        : { allow_trial: false }),
      success_url: `${base}?checkout=success&session_id={CHECKOUT_ID}`,
      return_url: `${base}?checkout=cancel`,
      allow_discount_codes: true,
    });
    if (acct.kind === 'org') {
      await prisma.$transaction((tx) =>
        this.auditOrg(tx, acct.id, user.id, AuditAction.BILLING_CHECKOUT_STARTED, {
          sessionId: session.id,
          plan: input.plan,
          interval: input.interval,
          seats: seats?.seats ?? 1,
        }),
      );
    }
    return {
      url: session.url,
      sessionId: session.id,
      chargedAt: trialDays ? new Date(now.getTime() + trialDays * DAY_MS) : null,
    };
  }

  /** POST /billing/:kind/:id/portal — payment method, invoices, cancel, interval. */
  async portal(userId: string, kind: string, id: string) {
    const { acct, role } = await this.resolve(userId, kind, id);
    this.assertManage(role, acct);
    const sub = await this.sub(acct);
    if (!sub?.billingCustomerId) throw new AppError('NO_STRIPE_CUSTOMER', 404);
    const polar = getPolar();
    // A customer that has had a seat-based product is a team in Polar (a
    // person can switch to one in the portal too), and a portal session for a
    // team must name the member: always send the owner when there is one.
    const member = (await polar.customers.members(sub.billingCustomerId, 'owner')).items[0]?.id;
    const session = await polar.customerSessions.create({
      customer_id: sub.billingCustomerId,
      ...(member ? { member_id: member } : {}),
      return_url: `${webAppUrl()}/account/billing/`,
    });
    if (acct.kind === 'org') {
      await prisma.$transaction((tx) =>
        this.auditOrg(tx, acct.id, userId, AuditAction.BILLING_PORTAL_OPENED, {}),
      );
    }
    return { url: session.customer_portal_url };
  }

  /**
   * POST /billing/org/:id/seats — owner only. Refuses `quantity < used`
   * before calling Polar. Added seats are invoiced prorated at once. Removed
   * seats are neither refunded nor credited (user decision 2): the change is
   * scheduled in Polar for the next period, and the cap drops here at once.
   * The response says when the change takes effect (review deviation 2): a
   * decrease lowers the cap now (`seatsReleased: 'now'`) and the bill from
   * renewal (`billedFrom`).
   */
  async setSeats(userId: string, kind: string, id: string, quantity: number) {
    const { acct, role } = await this.resolve(userId, kind, id);
    if (acct.kind !== 'org')
      throw new AppError('VALIDATION_ERROR', 400, 'Seats belong to company accounts.');
    this.assertManage(role, acct);
    const used = (await this.companies.seatUsage(acct.id)).used;
    if (quantity < used) throw new AppError('SEATS_BELOW_USED', 409, undefined, { used });
    const sub = await this.sub(acct);
    if (!sub?.billingSubscriptionId || !hasLiveSubscription(sub))
      throw new AppError('NO_STRIPE_SUBSCRIPTION', 409);
    const current = await getPolar().subscriptions.get(sub.billingSubscriptionId);
    // `billed` is what this period was paid for; `from` is the cap in force
    // (lower than `billed` while a decrease waits for renewal).
    const billed = current.seats ?? sub.seats;
    const pending = current.pending_update?.seats != null;
    const from = effectiveSeats(current) ?? sub.seats;
    if (quantity !== from) {
      if (this.seatChangesInFlight.has(acct.id)) {
        throw new AppError('RATE_LIMITED', 409, 'A seat change is already in progress.');
      }
      this.seatChangesInFlight.add(acct.id);
      try {
        await this.applySeats(acct, sub, { billed, pending }, from, quantity, userId);
      } finally {
        this.seatChangesInFlight.delete(acct.id);
      }
    } else if (sub.seats !== quantity) {
      // Polar already has this count but the row does not (an earlier call
      // landed there and failed here): bring the row up to date, change nothing.
      await this.syncSubscription(sub.billingSubscriptionId, acct);
    }
    const status = await this.statusOf(acct, role);
    return { ...status, seatChange: seatChangeTerms(from, quantity, status.currentPeriodEnd) };
  }

  private async applySeats(
    acct: AccountRef,
    sub: { id: string; billingSubscriptionId: string | null },
    remote: { billed: number; pending: boolean },
    from: number,
    quantity: number,
    userId: string,
  ) {
    const polar = getPolar();
    const subId = sub.billingSubscriptionId!;
    const opts = { timeoutMs: POLAR_SEATS_TIMEOUT_MS };
    // QA D4: the seat lock is held across the used check, the Polar update
    // and the local cap, so an invite cannot land between check and cap.
    // Network calls under the lock; owner-only and rare.
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_seats:${acct.id}`}::text))`;
        const usedNow = (await this.companies.seatUsage(acct.id, tx)).used;
        if (quantity < usedNow)
          throw new AppError('SEATS_BELOW_USED', 409, undefined, { used: usedNow });
        // 10 s per call, inside the 30 s transaction. A retry after a timeout
        // starts from a fresh read of the subscription (setSeats), so a call
        // that did land is seen as "no change" and is not invoiced twice.
        await refusedSeats(async () => {
          if (quantity < remote.billed) {
            // Fewer than paid for: scheduled for renewal (replaces a pending change).
            await polar.subscriptions.update(
              subId,
              { seats: quantity, proration_behavior: 'next_period' },
              opts,
            );
          } else {
            // Back to, or above, what is paid for: drop the scheduled decrease first.
            if (remote.pending)
              await polar.subscriptions.update(subId, { pending_update: null }, opts);
            if (quantity > remote.billed) {
              await polar.subscriptions.update(
                subId,
                { seats: quantity, proration_behavior: 'invoice' },
                opts,
              );
            }
          }
        });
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
    const polar = getPolar();
    let subId: string | null = null;
    let customerId: string | null = null;
    if (sessionId) {
      const session = await polar.checkouts.get(sessionId);
      const owner = accountFromMetadata(session.metadata);
      if (!owner || owner.kind !== acct.kind || owner.id !== acct.id)
        throw new AppError('NOT_COMPANY_MEMBER', 404);
      customerId = str(session.customer_id);
      subId = str(session.subscription_id);
    } else {
      subId = (await this.sub(acct))?.billingSubscriptionId ?? null;
    }
    // Polar leaves subscription_id empty on a checkout, and creates the
    // subscription a few seconds after sending the buyer back: until a
    // webhook links it, find the account's live one in Polar.
    if (!subId) subId = await this.findLiveSubscription(acct, customerId);
    if (subId) await this.syncSubscription(subId, acct, customerId ? { customerId } : undefined);
    return this.statusOf(acct, role);
  }

  /** The account's newest subscription in Polar that has not ended. */
  private async findLiveSubscription(acct: AccountRef, customerId: string | null): Promise<string | null> {
    const { items } = await getPolar().subscriptions.list(
      customerId ? { customer_id: customerId } : { external_customer_id: `${acct.kind}:${acct.id}` },
    );
    const mine = items.find((s) => {
      const o = accountFromMetadata(s.metadata);
      return o?.kind === acct.kind && o.id === acct.id && !ENDED.has(s.status);
    });
    return mine?.id ?? null;
  }

  // ─────────────────────────────────────────────────────────
  // Webhook
  // ─────────────────────────────────────────────────────────

  /**
   * Every subscription, checkout and order event re-fetches the subscription;
   * the payload is used only to find it (its id, and the account in metadata).
   */
  async handleEvent(event: PolarEvent): Promise<void> {
    const data = event.data;
    if (event.type.startsWith('subscription.')) {
      const subId = str(data.id);
      if (subId) await this.syncSubscription(subId, accountFromMetadata(data.metadata));
      return;
    }
    if (event.type === 'checkout.updated' || event.type.startsWith('order.')) {
      // A checkout has a subscription once it succeeded; an order of a
      // one-time product has none.
      const subId = str(data.subscription_id);
      if (subId) {
        await this.syncSubscription(subId, accountFromMetadata(data.metadata), {
          customerId: str(data.customer_id),
        });
      }
      return;
    }
    this.log.debug(`unhandled Polar event ${event.type}`);
  }

  /**
   * Fetch the subscription from Polar and write it to its account row,
   * unless a newer fetch already wrote it (`billing_synced_at`). Plan and
   * interval come from the product id; seats from the subscription (a
   * decrease scheduled for renewal already counts).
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
    const remote = await getPolar().subscriptions.get(subId);
    const customerId = str(remote.customer_id) ?? opts.customerId ?? null;
    const hintAcct = accountFromMetadata(remote.metadata) ?? hint;

    const result = await prisma.$transaction(async (tx) => {
      let row = await tx.subscription.findUnique({ where: { billingSubscriptionId: subId } });
      if (!row && hintAcct) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`billing:${hintAcct.kind}:${hintAcct.id}`}::text))`;
        row = await tx.subscription.findUnique({ where: accountWhere(hintAcct) });
        // QA D2: metadata naming an account that does not exist is
        // acknowledged (logged), not a 500 that Polar keeps retrying.
        if (!row && (await this.accountExists(tx, hintAcct))) {
          row = await tx.subscription.create({ data: { ...accountWhere(hintAcct) } });
        }
      }
      if (!row && customerId) {
        row = await tx.subscription.findFirst({
          where: {
            billingCustomerId: customerId,
            OR: [{ userId: { not: null } }, { organizationId: { not: null } }],
          },
        });
      }
      if (!row) {
        this.log.warn(`Polar subscription ${subId} matches no account`);
        return null;
      }
      const acct = accountOf(row);
      const status = mapPolarStatus(remote.status);
      // Review #6: a subscription whose first payment never went through is
      // not a paid plan and not a lapse. Write nothing (plan, state, ids and
      // grace stay as they were); `updated` to active writes it later.
      if (UNPAID_START.has(status)) return null;
      // An account switches to another Polar subscription only when its
      // current one is over; a late event for an old one never wins.
      if (row.billingSubscriptionId && row.billingSubscriptionId !== subId) {
        const currentOver = !hasLiveSubscription(row);
        if (!currentOver || !LIVE.has(status)) return null;
      }

      const productId = str(remote.product_id);
      const mapped =
        productId && acct ? this.entitlements.planFromPriceId(productId, acct.kind) : null;
      if (productId && !mapped) this.log.warn(`unknown Polar product ${productId}; plan kept`);
      if (acct && mapped && mapped.plan !== paidPlanFor(acct.kind)) {
        // Moved in Polar's portal to a product this kind of account does not buy.
        this.log.warn(
          `Polar subscription ${subId}: product ${productId} on a ${acct.kind} account gives ${mapped.plan}`,
        );
      }
      const plan = mapped?.plan ?? row.plan;
      const interval = mapped?.interval ?? row.interval;
      const live = LIVE.has(status);
      const graceUntil = live
        ? null
        : (row.graceUntil ?? new Date(fetchedAt.getTime() + PLAN_GRACE_DAYS * DAY_MS));
      const trialEnd = dateOf(remote.trial_end);
      const data = {
        plan,
        interval,
        status,
        // Seats are bought with a company plan; none without one.
        seats:
          acct?.kind === 'org' && plan !== PlanTier.FREE
            ? (effectiveSeats(remote) ?? row.seats)
            : 1,
        billingCustomerId: customerId ?? row.billingCustomerId,
        billingSubscriptionId: subId,
        billingProductId: productId ?? row.billingProductId,
        currentPeriodEnd: dateOf(remote.current_period_end) ?? row.currentPeriodEnd,
        cancelAtPeriodEnd: !!remote.cancel_at_period_end,
        trialEndsAt:
          status === SubscriptionStatus.TRIALING && trialEnd ? trialEnd : row.trialEndsAt,
        graceUntil,
        // Second review must-fix 1: set once when a charge went through
        // (ACTIVE), never cleared. TRIALING and past_due after a trial are not paid.
        everPaidAt:
          row.everPaidAt ??
          (provesPayment(
            status,
            remote.trial_end,
            row.billingSubscriptionId === subId && row.status === SubscriptionStatus.TRIALING,
          )
            ? fetchedAt
            : null),
        billingSyncedAt: fetchedAt,
      };
      const written = await tx.subscription.updateMany({
        where: {
          id: row.id,
          OR: [{ billingSyncedAt: null }, { billingSyncedAt: { lt: fetchedAt } }],
        },
        data,
      });
      if (written.count !== 1) return null; // a newer fetch already wrote this row

      const changed =
        row.plan !== plan ||
        row.status !== status ||
        row.seats !== data.seats ||
        row.cancelAtPeriodEnd !== data.cancelAtPeriodEnd;
      if (acct?.kind === 'org') {
        if (opts.extra)
          await this.auditOrg(
            tx,
            acct.id,
            opts.actorId ?? null,
            opts.extra.action,
            opts.extra.metadata,
          );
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

  private async auditOrg(
    tx: Tx,
    orgId: string,
    actorId: string | null,
    action: AuditAction,
    metadata: Prisma.InputJsonValue,
  ) {
    const acct = await this.entitlements.forOrg(tx, orgId);
    await this.audit.recordOrg(
      tx,
      { organizationId: orgId, actorId, action, metadata },
      this.entitlements.auditRetentionDays(acct),
    );
  }

  /** After commit: SSE `account` event for the account's open workspaces. */
  private async notify(acct: AccountRef) {
    await this.notifier.notify(
      acct.kind === 'user' ? { userId: acct.id } : { organizationId: acct.id },
    );
  }
}
