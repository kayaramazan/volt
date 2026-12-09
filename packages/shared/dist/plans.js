"use strict";
// F8-03: the one plan-limit table. Every numeric plan limit lives here; the
// backend `EntitlementService` is the only server code that reads it, and the
// desktop and web only display it. Values for FREE, PRO and BUSINESS are the
// roadmap placeholders (docs/06-team-collab-roadmap.md, phase 8 table). The
// TEAM_LEGACY_* rows equal the pre-phase-8 per-team limits, so teams that
// existed before companies keep exactly what they had (user decision 3).
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLAN_LIMITS = exports.PLANS = exports.FREE_TEAM = exports.PLAN_NEAR_LIMIT_RATIO = exports.PLAN_TRIAL_DAYS = exports.PLAN_GRACE_DAYS = exports.UNLIMITED = exports.PLAN_TIER_NAMES = void 0;
exports.teamLegacyTier = teamLegacyTier;
exports.effectivePlan = effectivePlan;
exports.planLimit = planLimit;
exports.withinLimit = withinLimit;
exports.PLAN_TIER_NAMES = [
    'FREE',
    'PRO',
    'BUSINESS',
    'TEAM_LEGACY_FREE',
    'TEAM_LEGACY_PRO',
];
/** No cap. Never sent over the wire as a number (JSON turns it into null). */
exports.UNLIMITED = Number.POSITIVE_INFINITY;
exports.PLAN_GRACE_DAYS = 14;
exports.PLAN_TRIAL_DAYS = 7;
/** Near-limit hint threshold (F8-ui A2): shown at 90% or more. */
exports.PLAN_NEAR_LIMIT_RATIO = 0.9;
const DAY_MS = 86_400_000;
/**
 * Small teams on the Free plan. While `enabled`, a company on Free (never
 * billed, or after its trial or subscription ended) keeps one team of up to
 * `seats` people with shared workspaces, inside the Free workspace and
 * request caps. Comments, folder permissions, forks and more teams stay paid.
 *
 * To make teams a paid feature again, set `enabled` to false and deploy the
 * backend: Free goes back to 1 seat and no teams. Free teams that exist then
 * keep working and only stop growing (no new members, teams or team
 * workspaces) until they subscribe; nothing becomes read-only or is deleted.
 * The website and the app read this table, so their texts follow.
 */
exports.FREE_TEAM = { enabled: true, seats: 5, teams: 1 };
const freeTeam = exports.FREE_TEAM.enabled;
exports.PLANS = {
    FREE: {
        scope: 'account',
        seats: freeTeam ? exports.FREE_TEAM.seats : 1,
        trialSeats: freeTeam ? exports.FREE_TEAM.seats : 1,
        teams: freeTeam ? exports.FREE_TEAM.teams : 0,
        workspaces: 3,
        requestsPerWorkspace: 500,
        chainBoardsPerWorkspace: 10,
        mocksPerCollection: 20,
        sharedWorkspaces: freeTeam,
        collaboration: false,
        publishedDocs: 0,
        folderPermissions: false,
        forks: false,
        changeHistoryDays: 7,
        auditLog: false,
        auditRetentionDays: 365,
        lapseReadOnly: false,
        restrictedTo: 'FREE',
        priceEnv: { month: null, year: null },
    },
    PRO: {
        scope: 'account',
        seats: 1,
        trialSeats: 1,
        teams: 0,
        workspaces: 20,
        requestsPerWorkspace: 5_000,
        chainBoardsPerWorkspace: 200,
        mocksPerCollection: 100,
        sharedWorkspaces: false,
        collaboration: false,
        publishedDocs: 5,
        folderPermissions: false,
        forks: false,
        changeHistoryDays: 30,
        auditLog: false,
        auditRetentionDays: 365,
        lapseReadOnly: true,
        restrictedTo: 'FREE',
        priceEnv: { month: 'STRIPE_PRICE_PRO_MONTHLY', year: 'STRIPE_PRICE_PRO_YEARLY' },
    },
    BUSINESS: {
        scope: 'account',
        seats: 1,
        trialSeats: 10,
        teams: 10,
        workspaces: 100,
        requestsPerWorkspace: 20_000,
        chainBoardsPerWorkspace: 200,
        mocksPerCollection: 100,
        sharedWorkspaces: true,
        collaboration: true,
        publishedDocs: 50,
        folderPermissions: true,
        forks: true,
        changeHistoryDays: 90,
        auditLog: true,
        auditRetentionDays: 365,
        lapseReadOnly: true,
        restrictedTo: 'FREE',
        priceEnv: { month: 'STRIPE_PRICE_BUSINESS_MONTHLY', year: 'STRIPE_PRICE_BUSINESS_YEARLY' },
    },
    // Pre-phase-8 limits: 5 members / 3 workspaces per team, no request cap,
    // the F3 technical caps for boards and mocks, audit log for team owners.
    TEAM_LEGACY_FREE: {
        scope: 'team',
        seats: 5,
        trialSeats: 5,
        teams: exports.UNLIMITED, // pre-phase-8 had no team cap (D5 / F8QA-06)
        workspaces: 3,
        requestsPerWorkspace: exports.UNLIMITED,
        chainBoardsPerWorkspace: 200,
        mocksPerCollection: 100,
        sharedWorkspaces: true,
        collaboration: false,
        publishedDocs: 0,
        folderPermissions: false,
        forks: false,
        changeHistoryDays: 7,
        auditLog: true,
        auditRetentionDays: 365,
        lapseReadOnly: false,
        restrictedTo: 'TEAM_LEGACY_FREE',
        priceEnv: { month: null, year: null },
    },
    TEAM_LEGACY_PRO: {
        scope: 'team',
        seats: 100,
        trialSeats: 100,
        teams: exports.UNLIMITED, // pre-phase-8 had no team cap (D5 / F8QA-06)
        workspaces: 25,
        requestsPerWorkspace: exports.UNLIMITED,
        chainBoardsPerWorkspace: 200,
        mocksPerCollection: 100,
        sharedWorkspaces: true,
        collaboration: false,
        publishedDocs: 0,
        folderPermissions: false,
        forks: false,
        changeHistoryDays: 30,
        auditLog: true,
        auditRetentionDays: 365,
        lapseReadOnly: false,
        restrictedTo: 'TEAM_LEGACY_FREE',
        priceEnv: { month: 'STRIPE_PRICE_PRO_MONTHLY', year: null },
    },
};
/** Pre-phase-8 team plan names (Prisma `PlanTier` FREE/PRO on a team-owned
 *  subscription row) mapped to their legacy rows. */
function teamLegacyTier(plan) {
    if (plan === 'PRO' || plan === 'TEAM_LEGACY_PRO')
        return 'TEAM_LEGACY_PRO';
    if (plan === 'BUSINESS')
        return 'BUSINESS';
    return 'TEAM_LEGACY_FREE';
}
const LAPSED = new Set(['PAST_DUE', 'UNPAID', 'CANCELED', 'PAUSED']);
/** First payment never went through: nothing was bought (review #6). */
const INCOMPLETE = new Set(['INCOMPLETE', 'INCOMPLETE_EXPIRED']);
function toDate(v) {
    if (v == null)
        return null;
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
}
function tierOf(plan) {
    return exports.PLAN_TIER_NAMES.includes(plan) ? plan : 'FREE';
}
/**
 * `sub` null = never billed: `fallback` plan, active. Rules (F8.md F8-04):
 * - ACTIVE → active (a cancel at period end keeps it active, with `endsAt`).
 * - TRIALING with a Stripe subscription → trial (Stripe charges at its end).
 * - TRIALING or ACTIVE without a Stripe subscription but with `trialEndsAt`
 *   is the local trial: trial until `trialEndsAt`, then lapsed.
 * - INCOMPLETE / INCOMPLETE_EXPIRED (first payment never went through):
 *   a running local trial stays a trial; otherwise the account is treated
 *   as never billed (`fallback`, active). No grace, no read-only.
 * - Lapsed (past_due, unpaid, canceled, paused, local trial over) → grace
 *   until `graceUntil` (paid limits still apply), then restricted. Without a
 *   stored `graceUntil` it is derived from the trial end or the period end
 *   plus PLAN_GRACE_DAYS; with neither, restricted.
 * - Restricted makes over-cap workspaces read-only only when the account
 *   ever paid (`everPaidAt` set); never-paid accounts only stop growing
 *   (decision 5), including a trial whose first charge was declined.
 */
function effectivePlan(sub, now = new Date(), fallback = 'FREE') {
    if (!sub) {
        return {
            plan: fallback,
            state: 'active',
            graceUntil: null,
            trialEndsAt: null,
            endsAt: null,
            limits: fallback,
            readOnlyOverflow: false,
        };
    }
    const plan = tierOf(sub.plan);
    const def = exports.PLANS[plan];
    const trialEndsAt = toDate(sub.trialEndsAt);
    const hasStripe = !!sub.stripeSubscriptionId;
    const localTrial = !hasStripe && trialEndsAt !== null && (sub.status === 'TRIALING' || sub.status === 'ACTIVE');
    const everPaid = toDate(sub.everPaidAt) !== null;
    const t = now.getTime();
    if (INCOMPLETE.has(sub.status)) {
        if (trialEndsAt && !hasStripe && t < trialEndsAt.getTime()) {
            return { plan, trialEndsAt, endsAt: null, readOnlyOverflow: false, state: 'trial', graceUntil: null, limits: plan };
        }
        return effectivePlan(null, now, fallback);
    }
    const base = { plan, trialEndsAt: null, endsAt: null, readOnlyOverflow: false };
    let lapsedFrom = null;
    if (localTrial) {
        if (t < trialEndsAt.getTime()) {
            return { ...base, state: 'trial', graceUntil: null, trialEndsAt, limits: plan };
        }
        lapsedFrom = trialEndsAt;
    }
    else if (sub.status === 'TRIALING') {
        return { ...base, state: 'trial', graceUntil: null, trialEndsAt, limits: plan };
    }
    else if (sub.status === 'ACTIVE' || !LAPSED.has(sub.status)) {
        const endsAt = sub.cancelAtPeriodEnd ? toDate(sub.currentPeriodEnd) : null;
        return { ...base, state: 'active', graceUntil: null, endsAt, limits: plan };
    }
    else {
        lapsedFrom = toDate(sub.currentPeriodEnd);
    }
    const graceUntil = toDate(sub.graceUntil) ??
        (lapsedFrom ? new Date(lapsedFrom.getTime() + exports.PLAN_GRACE_DAYS * DAY_MS) : null);
    if (graceUntil && t < graceUntil.getTime()) {
        return { ...base, state: 'grace', graceUntil, limits: plan };
    }
    return {
        ...base,
        state: 'restricted',
        graceUntil,
        limits: def.restrictedTo,
        readOnlyOverflow: def.lapseReadOnly && everPaid,
    };
}
/** The numeric cap of `key` for an evaluated plan. `seatQuantity` is the
 *  purchased seat count of a per-seat plan (ignored when unknown). */
function planLimit(eff, key, seatQuantity) {
    const def = exports.PLANS[eff.limits];
    if (key === 'seats') {
        // Seats bought during a trial count at once (review #3).
        if (eff.state === 'trial')
            return Math.max(def.trialSeats, def.seats, seatQuantity ?? 0);
        if (seatQuantity != null && eff.state !== 'restricted')
            return Math.max(seatQuantity, def.seats);
        return def.seats;
    }
    return def[key];
}
/** Can `used` grow by `delta` under `max`? Shrinking is always allowed. */
function withinLimit(max, used, delta = 1) {
    if (delta <= 0)
        return true;
    return used + delta <= max;
}
exports.PLAN_LIMITS = {
    FREE: {
        maxMembers: exports.PLANS.TEAM_LEGACY_FREE.seats,
        maxWorkspaces: exports.PLANS.TEAM_LEGACY_FREE.workspaces,
    },
    PRO: {
        maxMembers: exports.PLANS.TEAM_LEGACY_PRO.seats,
        maxWorkspaces: exports.PLANS.TEAM_LEGACY_PRO.workspaces,
    },
};
//# sourceMappingURL=plans.js.map