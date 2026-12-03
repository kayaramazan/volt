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
exports.AccountBillingService = void 0;
exports.mapStripeStatus = mapStripeStatus;
exports.seatChangeTerms = seatChangeTerms;
exports.provesPayment = provesPayment;
// F8-02: billing accounts (a user XOR a company). Local trial (no card, no
// Stripe call), Checkout and portal through the existing stripe.client,
// seats, refresh, and the webhook sync: every event re-fetches the Stripe
// subscription and the newest fetch wins (stripe_synced_at), so redelivered
// or out-of-order events are harmless without an event table. Trial and
// grace expiry are evaluated at read time; there is no timer.
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../common/app.error");
const rate_limit_1 = require("../common/rate-limit");
const audit_service_1 = require("../audit/audit.service");
const company_service_1 = require("../company/company.service");
const account_notifier_1 = require("../company/account-notifier");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const account_1 = require("./account");
const stripe_client_1 = require("./stripe.client");
const DAY_MS = 86_400_000;
/** Stripe Checkout needs `subscription_data.trial_end` at least 48 h ahead. */
const MIN_CHECKOUT_TRIAL_MS = 48 * 60 * 60 * 1000;
/** setSeats: Stripe request timeout, below the transaction that holds the seat lock. */
const STRIPE_SEATS_TIMEOUT_MS = 10_000;
const SEATS_TX_TIMEOUT_MS = 30_000;
const LIVE = new Set([db_1.SubscriptionStatus.ACTIVE, db_1.SubscriptionStatus.TRIALING]);
const LAPSED_PAID = new Set([
    db_1.SubscriptionStatus.PAST_DUE,
    db_1.SubscriptionStatus.UNPAID,
    db_1.SubscriptionStatus.CANCELED,
    db_1.SubscriptionStatus.PAUSED,
]);
const UNPAID_START = new Set([
    db_1.SubscriptionStatus.INCOMPLETE,
    db_1.SubscriptionStatus.INCOMPLETE_EXPIRED,
]);
function mapStripeStatus(s) {
    switch (s) {
        case 'active':
            return db_1.SubscriptionStatus.ACTIVE;
        case 'trialing':
            return db_1.SubscriptionStatus.TRIALING;
        case 'past_due':
            return db_1.SubscriptionStatus.PAST_DUE;
        case 'canceled':
            return db_1.SubscriptionStatus.CANCELED;
        case 'incomplete':
            return db_1.SubscriptionStatus.INCOMPLETE;
        case 'incomplete_expired':
            return db_1.SubscriptionStatus.INCOMPLETE_EXPIRED;
        case 'unpaid':
            return db_1.SubscriptionStatus.UNPAID;
        case 'paused':
            return db_1.SubscriptionStatus.PAUSED;
        default:
            return db_1.SubscriptionStatus.INCOMPLETE;
    }
}
/**
 * When a seat change takes effect. Increase: usable now, invoiced prorated
 * now. Decrease: the cap drops now, the lower price applies from renewal,
 * no refund. No change: nothing.
 */
function seatChangeTerms(from, to, periodEnd) {
    const renewal = periodEnd ? new Date(periodEnd).toISOString() : null;
    if (to > from)
        return { from, to, seatsAdded: 'now', seatsReleased: null, billedFrom: 'now', refund: false };
    if (to < from)
        return { from, to, seatsAdded: null, seatsReleased: 'now', billedFrom: renewal, refund: false };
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
function provesPayment(status, trialEnd, wasTrialing = false) {
    if (status === db_1.SubscriptionStatus.ACTIVE)
        return true;
    return LAPSED_PAID.has(status) && !trialEnd && !wasTrialing;
}
const idOf = (v) => v == null ? null : typeof v === 'string' ? v : v.id;
/** Account named in Stripe metadata we set at checkout (`accountKind`, `accountId`). */
function accountFromMetadata(md) {
    const kind = md?.accountKind;
    const id = md?.accountId;
    if ((kind === 'user' || kind === 'org') && id && /^[0-9a-f-]{36}$/i.test(id))
        return { kind, id };
    return null;
}
let AccountBillingService = class AccountBillingService {
    log = new common_1.Logger('AccountBilling');
    /** POST .../refresh: 5 per account per minute (bounded, no timer). */
    refreshLimiter = new rate_limit_1.FixedWindowLimiter({ max: 5, windowMs: 60_000, maxKeys: 5_000 });
    /** Companies with a seat change in flight (second review should-fix 3):
     *  a second request is refused before it opens a transaction, so double
     *  clicks or retries cannot pile up pool connections on the seat lock.
     *  Bounded by concurrent requests; entries are removed in `finally`. */
    seatChangesInFlight = new Set();
    companies;
    entitlements;
    audit;
    notifier;
    /** Injectable clock: tests drive out-of-order fetches with it. */
    now = () => new Date();
    constructor(companies, entitlements, audit, notifier) {
        this.notifier = notifier ?? new account_notifier_1.AccountNotifier();
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
        this.audit = audit ?? new audit_service_1.AuditService();
        this.companies = companies ?? new company_service_1.CompanyService(undefined, this.audit, this.entitlements, this.notifier);
    }
    // ─────────────────────────────────────────────────────────
    // Access
    // ─────────────────────────────────────────────────────────
    /** `kind/id` from the route. A user account is always the caller's own ('me' or their id). */
    async resolve(userId, kind, id) {
        if (kind === 'user') {
            if (id !== 'me' && id !== userId)
                throw new app_error_1.AppError('NOT_COMPANY_MEMBER', 404);
            return { acct: { kind: 'user', id: userId }, role: null };
        }
        if (kind === 'org') {
            const m = await this.companies.membership(userId, id);
            // Billing is for owners (manage) and admins (read). Members: 403.
            if (m.role === db_1.OrgRole.MEMBER)
                throw new app_error_1.AppError('COMPANY_ROLE', 403);
            return { acct: { kind: 'org', id }, role: m.role };
        }
        throw new app_error_1.AppError('VALIDATION_ERROR', 400, 'kind must be user or org.');
    }
    assertManage(role, acct) {
        if (acct.kind === 'org' && role !== db_1.OrgRole.OWNER) {
            throw new app_error_1.AppError('COMPANY_ROLE', 403, 'Only the company owner can change billing.');
        }
    }
    sub(acct, db = db_1.prisma) {
        return db.subscription.findUnique({ where: (0, account_1.accountWhere)(acct) });
    }
    // ─────────────────────────────────────────────────────────
    // Read
    // ─────────────────────────────────────────────────────────
    /** GET /billing/:kind/:id */
    async status(userId, kind, id) {
        const { acct, role } = await this.resolve(userId, kind, id);
        return this.statusOf(acct, role);
    }
    async statusOf(acct, role) {
        const sub = await this.sub(acct);
        const s = (0, account_1.summarize)(sub, this.now());
        const account = acct.kind === 'user'
            ? await this.entitlements.forUser(db_1.prisma, acct.id)
            : await this.entitlements.forOrg(db_1.prisma, acct.id);
        const seatsMax = this.entitlements.limit(account, 'seats');
        const seats = acct.kind === 'org'
            ? { used: (await this.companies.seatUsage(acct.id)).used, max: Number.isFinite(seatsMax) ? seatsMax : null }
            : null;
        const canManage = acct.kind === 'user' || role === db_1.OrgRole.OWNER;
        return {
            account: acct,
            ...s,
            seatsInUse: seats,
            configured: (0, stripe_client_1.isBillingConfigured)(),
            canManage,
            // A personal account can start the 7-day Pro trial once; companies get it at creation.
            canStartTrial: acct.kind === 'user' && !s.trialUsed && !(0, account_1.hasLiveStripeSubscription)(sub),
            intervals: {
                MONTH: !!this.entitlements.priceIdFor((0, account_1.paidPlanFor)(acct.kind), 'MONTH'),
                YEAR: !!this.entitlements.priceIdFor((0, account_1.paidPlanFor)(acct.kind), 'YEAR'),
            },
        };
    }
    // ─────────────────────────────────────────────────────────
    // Trial (local: no card, no Stripe call, once per account)
    // ─────────────────────────────────────────────────────────
    /** POST /billing/user/me/trial */
    async startUserTrial(userId) {
        const acct = { kind: 'user', id: userId };
        const now = this.now();
        try {
            await db_1.prisma.$transaction(async (tx) => {
                await tx.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${`billing:user:${userId}`}::text))`;
                const sub = await this.sub(acct, tx);
                if (sub?.trialUsedAt || (0, account_1.hasLiveStripeSubscription)(sub))
                    throw new app_error_1.AppError('TRIAL_ALREADY_USED', 409);
                const fields = (0, account_1.trialFields)('user', now);
                if (sub)
                    await tx.subscription.update({ where: { id: sub.id }, data: fields });
                else
                    await tx.subscription.create({ data: { userId, ...fields } });
            });
        }
        catch (e) {
            if (e instanceof db_1.Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
                throw new app_error_1.AppError('TRIAL_ALREADY_USED', 409);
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
    async checkout(user, kind, id, input) {
        const { acct, role } = await this.resolve(user.id, kind, id);
        this.assertManage(role, acct);
        if (input.plan !== (0, account_1.paidPlanFor)(acct.kind)) {
            throw new app_error_1.AppError('VALIDATION_ERROR', 400, `This account can buy ${(0, account_1.paidPlanFor)(acct.kind)} only.`);
        }
        const priceId = this.entitlements.priceIdFor(input.plan, input.interval);
        if (!priceId)
            throw new app_error_1.AppError('STRIPE_PRICE_NOT_CONFIGURED', 503);
        (0, stripe_client_1.getStripeConfig)(); // 503 STRIPE_NOT_CONFIGURED when billing is off
        const sub = await this.sub(acct);
        if ((0, account_1.hasLiveStripeSubscription)(sub)) {
            // One Stripe subscription per account: changes go through the portal.
            throw new app_error_1.AppError('SUBSCRIPTION_ACTIVE', 409, 'This account already has a subscription. Manage it in the portal.');
        }
        let quantity = 1;
        if (acct.kind === 'org') {
            const used = (await this.companies.seatUsage(acct.id)).used;
            quantity = input.seats ?? used;
            if (quantity < used)
                throw new app_error_1.AppError('SEATS_BELOW_USED', 409, undefined, { used });
        }
        const now = this.now();
        const trialEnd = sub?.trialEndsAt && sub.trialEndsAt.getTime() - now.getTime() >= MIN_CHECKOUT_TRIAL_MS
            ? Math.floor(sub.trialEndsAt.getTime() / 1000)
            : undefined;
        const metadata = { accountKind: acct.kind, accountId: acct.id };
        const base = `${(0, stripe_client_1.webAppUrl)()}/account/billing/`;
        const session = await (0, stripe_client_1.getStripe)().checkout.sessions.create({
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
            await db_1.prisma.$transaction((tx) => this.auditOrg(tx, acct.id, user.id, db_1.AuditAction.BILLING_CHECKOUT_STARTED, {
                sessionId: session.id,
                plan: input.plan,
                interval: input.interval,
                seats: quantity,
            }));
        }
        return { url: session.url, sessionId: session.id, chargedAt: trialEnd ? new Date(trialEnd * 1000) : null };
    }
    /** POST /billing/:kind/:id/portal — payment method, invoices, cancel, interval. */
    async portal(userId, kind, id) {
        const { acct, role } = await this.resolve(userId, kind, id);
        this.assertManage(role, acct);
        const sub = await this.sub(acct);
        if (!sub?.stripeCustomerId)
            throw new app_error_1.AppError('NO_STRIPE_CUSTOMER', 404);
        const session = await (0, stripe_client_1.getStripe)().billingPortal.sessions.create({
            customer: sub.stripeCustomerId,
            return_url: `${(0, stripe_client_1.webAppUrl)()}/account/billing/`,
        });
        if (acct.kind === 'org') {
            await db_1.prisma.$transaction((tx) => this.auditOrg(tx, acct.id, userId, db_1.AuditAction.BILLING_PORTAL_OPENED, {}));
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
    async setSeats(userId, kind, id, quantity) {
        const { acct, role } = await this.resolve(userId, kind, id);
        if (acct.kind !== 'org')
            throw new app_error_1.AppError('VALIDATION_ERROR', 400, 'Seats belong to company accounts.');
        this.assertManage(role, acct);
        const used = (await this.companies.seatUsage(acct.id)).used;
        if (quantity < used)
            throw new app_error_1.AppError('SEATS_BELOW_USED', 409, undefined, { used });
        const sub = await this.sub(acct);
        if (!sub?.stripeSubscriptionId || !(0, account_1.hasLiveStripeSubscription)(sub))
            throw new app_error_1.AppError('NO_STRIPE_SUBSCRIPTION', 409);
        const stripe = (0, stripe_client_1.getStripe)();
        const current = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId);
        const item = current.items.data[0];
        if (!item)
            throw new app_error_1.AppError('NO_STRIPE_SUBSCRIPTION', 409);
        const from = item.quantity ?? sub.seats;
        if (quantity !== from) {
            if (this.seatChangesInFlight.has(acct.id)) {
                throw new app_error_1.AppError('RATE_LIMITED', 409, 'A seat change is already in progress.');
            }
            this.seatChangesInFlight.add(acct.id);
            try {
                await this.applySeats(acct, sub, item.id, from, quantity, userId);
            }
            finally {
                this.seatChangesInFlight.delete(acct.id);
            }
        }
        const status = await this.statusOf(acct, role);
        return { ...status, seatChange: seatChangeTerms(from, quantity, status.currentPeriodEnd) };
    }
    async applySeats(acct, sub, itemId, from, quantity, userId) {
        const stripe = (0, stripe_client_1.getStripe)();
        const subId = sub.stripeSubscriptionId;
        // QA D4: the seat lock is held across the used check, the Stripe update
        // and the local cap, so an invite cannot land between check and cap.
        // One network call under the lock; owner-only and rare.
        await db_1.prisma.$transaction(async (tx) => {
            await tx.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${`org_seats:${acct.id}`}::text))`;
            const usedNow = (await this.companies.seatUsage(acct.id, tx)).used;
            if (quantity < usedNow)
                throw new app_error_1.AppError('SEATS_BELOW_USED', 409, undefined, { used: usedNow });
            // 10 s without retries, inside the 30 s transaction. The key makes a
            // retry after a timeout a no-op in Stripe (no second invoice); the
            // last sync time keeps a later identical change from matching it.
            await stripe.subscriptions.update(subId, {
                items: [{ id: itemId, quantity }],
                proration_behavior: quantity > from ? 'always_invoice' : 'none',
            }, {
                timeout: STRIPE_SEATS_TIMEOUT_MS,
                maxNetworkRetries: 0,
                idempotencyKey: `seats:${acct.id}:${from}->${quantity}:${sub.stripeSyncedAt?.getTime() ?? 0}`,
            });
            await tx.subscription.update({ where: { id: sub.id }, data: { seats: quantity } });
        }, { timeout: SEATS_TX_TIMEOUT_MS });
        await this.syncSubscription(subId, acct, {
            actorId: userId,
            extra: { action: db_1.AuditAction.SEATS_CHANGED, metadata: { from, to: quantity } },
        });
        await this.notify(acct);
    }
    /**
     * POST /billing/:kind/:id/refresh {sessionId?} — the web return page calls
     * it once, so a late webhook never shows a paid user as Free. Same fetch as
     * the webhook. Rate-limited per account.
     */
    async refresh(userId, kind, id, sessionId) {
        const { acct, role } = await this.resolve(userId, kind, id);
        const key = `${acct.kind}:${acct.id}`;
        if (!this.refreshLimiter.hit(key).allowed)
            throw new app_error_1.AppError('RATE_LIMITED', 429);
        const stripe = (0, stripe_client_1.getStripe)();
        let subId = null;
        if (sessionId) {
            const session = await stripe.checkout.sessions.retrieve(sessionId);
            const owner = accountFromMetadata(session.metadata);
            if (!owner || owner.kind !== acct.kind || owner.id !== acct.id)
                throw new app_error_1.AppError('NOT_COMPANY_MEMBER', 404);
            subId = idOf(session.subscription);
            if (subId)
                await this.syncSubscription(subId, acct, { customerId: idOf(session.customer) });
        }
        else {
            subId = (await this.sub(acct))?.stripeSubscriptionId ?? null;
            if (subId)
                await this.syncSubscription(subId, acct);
        }
        return this.statusOf(acct, role);
    }
    // ─────────────────────────────────────────────────────────
    // Webhook
    // ─────────────────────────────────────────────────────────
    /** Every subscription, checkout and invoice event re-fetches the subscription; the payload is not used. */
    async handleEvent(event) {
        const obj = event.data.object;
        switch (event.type) {
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded': {
                const session = obj;
                const subId = idOf(session.subscription);
                if (!subId)
                    return;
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
                const sub = obj;
                await this.syncSubscription(sub.id, accountFromMetadata(sub.metadata) ?? (await this.legacyHint(sub.metadata)));
                return;
            }
            case 'invoice.paid':
            case 'invoice.payment_failed': {
                const inv = obj;
                const subId = idOf(inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null);
                if (subId)
                    await this.syncSubscription(subId, null);
                return;
            }
            default:
                this.log.debug(`unhandled Stripe event ${event.type}`);
        }
    }
    /** Pre-phase-8 checkouts carried `teamId`: bill the team's company. */
    async legacyHint(md) {
        const teamId = md?.teamId;
        if (!teamId || !/^[0-9a-f-]{36}$/i.test(teamId))
            return null;
        const team = await db_1.prisma.team.findUnique({ where: { id: teamId }, select: { organizationId: true } });
        return team?.organizationId ? { kind: 'org', id: team.organizationId } : null;
    }
    /**
     * Fetch the subscription from Stripe and write it to its account row,
     * unless a newer fetch already wrote it (`stripe_synced_at`). Plan and
     * interval come from the price id; seats from the item quantity.
     * `graceUntil` is set once when the account leaves active|trialing and
     * cleared when it is live again. Returns false when nothing was written.
     */
    async syncSubscription(subId, hint, opts = {}) {
        // QA D3: order writes by when the fetch started, not when it returned: a
        // slow response carrying older state loses to a later-started fetch.
        const fetchedAt = this.now();
        const remote = await (0, stripe_client_1.getStripe)().subscriptions.retrieve(subId);
        const customerId = idOf(remote.customer) ?? opts.customerId ?? null;
        const hintAcct = accountFromMetadata(remote.metadata) ?? hint;
        const result = await db_1.prisma.$transaction(async (tx) => {
            let row = await tx.subscription.findUnique({ where: { stripeSubscriptionId: subId } });
            if (!row && hintAcct) {
                await tx.$executeRaw `SELECT pg_advisory_xact_lock(hashtext(${`billing:${hintAcct.kind}:${hintAcct.id}`}::text))`;
                row = await tx.subscription.findUnique({ where: (0, account_1.accountWhere)(hintAcct) });
                // QA D2: metadata naming an account that does not exist is
                // acknowledged (logged), not a 500 that Stripe retries for days.
                if (!row && (await this.accountExists(tx, hintAcct))) {
                    row = await tx.subscription.create({ data: { ...(0, account_1.accountWhere)(hintAcct) } });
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
            const acct = (0, account_1.accountOf)(row);
            const status = mapStripeStatus(remote.status);
            // Review #6: a subscription whose first payment never went through is
            // not a paid plan and not a lapse. Write nothing (plan, state, ids and
            // grace stay as they were); `updated` to active writes it later.
            if (UNPAID_START.has(status))
                return null;
            // An account switches to another Stripe subscription only when its
            // current one is over; a late event for an old one never wins.
            if (row.stripeSubscriptionId && row.stripeSubscriptionId !== subId) {
                const currentOver = !(0, account_1.hasLiveStripeSubscription)(row);
                if (!currentOver || !LIVE.has(status))
                    return null;
            }
            const item = remote.items?.data?.[0];
            const mapped = item?.price?.id && acct ? this.entitlements.planFromPriceId(item.price.id, acct.kind) : null;
            if (item?.price?.id && !mapped)
                this.log.warn(`unknown Stripe price ${item.price.id}; plan kept`);
            const plan = mapped?.plan ?? row.plan;
            const interval = mapped?.interval ?? row.interval;
            const live = LIVE.has(status);
            const graceUntil = live ? null : row.graceUntil ?? new Date(fetchedAt.getTime() + shared_1.PLAN_GRACE_DAYS * DAY_MS);
            const periodEndUnix = item?.current_period_end ?? remote.current_period_end ?? null;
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
                trialEndsAt: status === db_1.SubscriptionStatus.TRIALING && remote.trial_end ? new Date(remote.trial_end * 1000) : row.trialEndsAt,
                graceUntil,
                // Second review must-fix 1: set once when a charge went through
                // (ACTIVE), never cleared. TRIALING and past_due after a trial are not paid.
                everPaidAt: row.everPaidAt ??
                    (provesPayment(status, remote.trial_end, row.stripeSubscriptionId === subId && row.status === db_1.SubscriptionStatus.TRIALING)
                        ? fetchedAt
                        : null),
                stripeSyncedAt: fetchedAt,
            };
            const written = await tx.subscription.updateMany({
                where: { id: row.id, OR: [{ stripeSyncedAt: null }, { stripeSyncedAt: { lt: fetchedAt } }] },
                data,
            });
            if (written.count !== 1)
                return null; // a newer fetch already wrote this row
            const changed = row.plan !== plan || row.status !== status || row.seats !== data.seats || row.cancelAtPeriodEnd !== data.cancelAtPeriodEnd;
            if (acct?.kind === 'org') {
                if (opts.extra)
                    await this.auditOrg(tx, acct.id, opts.actorId ?? null, opts.extra.action, opts.extra.metadata);
                if (row.plan !== plan || row.status !== status) {
                    await this.auditOrg(tx, acct.id, opts.actorId ?? null, db_1.AuditAction.PLAN_STATE_CHANGED, {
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
        if (result?.changed && result.acct)
            await this.notify(result.acct);
        return !!result;
    }
    // ─────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────
    async accountExists(tx, acct) {
        return acct.kind === 'user'
            ? (await tx.user.count({ where: { id: acct.id } })) > 0
            : (await tx.organization.count({ where: { id: acct.id } })) > 0;
    }
    async auditOrg(tx, orgId, actorId, action, metadata) {
        const acct = await this.entitlements.forOrg(tx, orgId);
        await this.audit.recordOrg(tx, { organizationId: orgId, actorId, action, metadata }, this.entitlements.auditRetentionDays(acct));
    }
    /** After commit: SSE `account` event for the account's open workspaces. */
    async notify(acct) {
        await this.notifier.notify(acct.kind === 'user' ? { userId: acct.id } : { organizationId: acct.id });
    }
};
exports.AccountBillingService = AccountBillingService;
exports.AccountBillingService = AccountBillingService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Optional)()),
    __param(1, (0, common_1.Optional)()),
    __param(2, (0, common_1.Optional)()),
    __param(3, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [company_service_1.CompanyService,
        entitlement_service_1.EntitlementService,
        audit_service_1.AuditService,
        account_notifier_1.AccountNotifier])
], AccountBillingService);
//# sourceMappingURL=account-billing.service.js.map