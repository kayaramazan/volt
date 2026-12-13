// F8-03: the one plan-limit table. Every numeric plan limit lives here; the
// backend `EntitlementService` is the only server code that reads it, and the
// desktop and web only display it. Values for FREE, PRO and BUSINESS are the
// roadmap placeholders (docs/06-team-collab-roadmap.md, phase 8 table). The
// TEAM_LEGACY_* rows equal the pre-phase-8 per-team limits, so teams that
// existed before companies keep exactly what they had (user decision 3).

export const PLAN_TIER_NAMES = [
  'FREE',
  'PRO',
  'BUSINESS',
  'TEAM_LEGACY_FREE',
  'TEAM_LEGACY_PRO',
] as const;
export type PlanTierName = (typeof PLAN_TIER_NAMES)[number];

/** Mirrors the Prisma `SubscriptionStatus` enum (the billing provider's statuses). */
export type PlanSubscriptionStatus =
  | 'ACTIVE'
  | 'TRIALING'
  | 'PAST_DUE'
  | 'CANCELED'
  | 'INCOMPLETE'
  | 'INCOMPLETE_EXPIRED'
  | 'UNPAID'
  | 'PAUSED';

/** No cap. Never sent over the wire as a number (JSON turns it into null). */
export const UNLIMITED = Number.POSITIVE_INFINITY;

export interface PlanDef {
  /** 'account' = limits apply to a billing account (user or company);
   *  'team' = pre-phase-8 rows whose limits apply per team. */
  scope: 'account' | 'team';
  /** Members (company members + guests + pending invites). Per seat plans
   *  use the purchased quantity instead; this is the plan's floor. */
  seats: number;
  /** Seats during a local trial (no purchased quantity yet). */
  trialSeats: number;
  teams: number;
  workspaces: number;
  requestsPerWorkspace: number;
  chainBoardsPerWorkspace: number;
  mocksPerCollection: number;
  sharedWorkspaces: boolean;
  /** F5: comments, @mentions, in-app notifications and presence (BUSINESS only). */
  collaboration: boolean;
  /** F6-04: published documentation pages per billing account (0 = feature off). */
  publishedDocs: number;
  /** F6-02: folder permissions (write allowlist per folder). */
  folderPermissions: boolean;
  /** F6-03 (F6b): fork and merge (Business only). */
  forks: boolean;
  changeHistoryDays: number;
  auditLog: boolean;
  auditRetentionDays: number;
  /** Paid plan whose lapse makes over-cap workspaces read-only (F8-04).
   *  False for FREE (nothing to lapse) and for the legacy team rows, which
   *  keep today's behaviour: a lapsed legacy team only stops growing. */
  lapseReadOnly: boolean;
  /** Limits a restricted (lapsed past grace) account falls back to. */
  restrictedTo: PlanTierName;
  /** Env var names of the Polar product ids (one product per plan and
   *  interval); null = no paid price. */
  priceEnv: { month: string | null; year: string | null };
}

export type PlanLimitKey =
  | 'seats'
  | 'teams'
  | 'workspaces'
  | 'requestsPerWorkspace'
  | 'chainBoardsPerWorkspace'
  | 'mocksPerCollection'
  | 'publishedDocs';

export const PLAN_GRACE_DAYS = 14;
export const PLAN_TRIAL_DAYS = 7;
/** Near-limit hint threshold (F8-ui A2): shown at 90% or more. */
export const PLAN_NEAR_LIMIT_RATIO = 0.9;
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
export const FREE_TEAM = { enabled: true, seats: 5, teams: 1 } as const;
const freeTeam = FREE_TEAM.enabled as boolean;

export const PLANS: Record<PlanTierName, PlanDef> = {
  FREE: {
    scope: 'account',
    seats: freeTeam ? FREE_TEAM.seats : 1,
    trialSeats: freeTeam ? FREE_TEAM.seats : 1,
    teams: freeTeam ? FREE_TEAM.teams : 0,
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
    priceEnv: { month: 'POLAR_PRODUCT_PRO_MONTHLY', year: 'POLAR_PRODUCT_PRO_YEARLY' },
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
    priceEnv: { month: 'POLAR_PRODUCT_BUSINESS_MONTHLY', year: 'POLAR_PRODUCT_BUSINESS_YEARLY' },
  },
  // Pre-phase-8 limits: 5 members / 3 workspaces per team, no request cap,
  // the F3 technical caps for boards and mocks, audit log for team owners.
  TEAM_LEGACY_FREE: {
    scope: 'team',
    seats: 5,
    trialSeats: 5,
    teams: UNLIMITED, // pre-phase-8 had no team cap (D5 / F8QA-06)
    workspaces: 3,
    requestsPerWorkspace: UNLIMITED,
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
    teams: UNLIMITED, // pre-phase-8 had no team cap (D5 / F8QA-06)
    workspaces: 25,
    requestsPerWorkspace: UNLIMITED,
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
    // Not sold. Only rows migrated from before companies hold this plan; no
    // Polar product maps to it (a company moving its subscription to the Pro
    // product must not land on these limits).
    priceEnv: { month: null, year: null },
  },
};

/** Pre-phase-8 team plan names (Prisma `PlanTier` FREE/PRO on a team-owned
 *  subscription row) mapped to their legacy rows. */
export function teamLegacyTier(plan: string): PlanTierName {
  if (plan === 'PRO' || plan === 'TEAM_LEGACY_PRO') return 'TEAM_LEGACY_PRO';
  if (plan === 'BUSINESS') return 'BUSINESS';
  return 'TEAM_LEGACY_FREE';
}

// ─────────────────────────────────────────────────────────
// Effective plan (F8-04). Pure: server, web and desktop agree.
// ─────────────────────────────────────────────────────────

export type PlanState = 'active' | 'trial' | 'grace' | 'restricted';

/** The subscription fields the evaluation needs (a plain shape, so it works
 *  on a Prisma row, a JSON payload or a test literal). */
export interface PlanSubscriptionInput {
  plan: PlanTierName | string;
  status: PlanSubscriptionStatus | string;
  /** Local trial (F8-02) or the paid subscription's trial end. */
  trialEndsAt?: Date | string | null;
  /** Set by billing when the account leaves active|trialing. */
  graceUntil?: Date | string | null;
  billingSubscriptionId?: string | null;
  billingCustomerId?: string | null;
  currentPeriodEnd?: Date | string | null;
  cancelAtPeriodEnd?: boolean | null;
  /** Set once by billing when a sync first sees ACTIVE (a charge went
   *  through). The only "ever paid" signal (review 2nd pass, must-fix 1). */
  everPaidAt?: Date | string | null;
}

export interface EffectivePlan {
  /** The plan the account holds (what it pays or paid for). */
  plan: PlanTierName;
  state: PlanState;
  /** End of the grace period while `state` is grace or restricted. */
  graceUntil: Date | null;
  /** Trial end while trialing (null otherwise). */
  trialEndsAt: Date | null;
  /** Period end of a subscription set to cancel at period end. */
  endsAt: Date | null;
  /** Row of PLANS whose limits apply now (restricted → `restrictedTo`). */
  limits: PlanTierName;
  /** Restricted and lapsed from a paid plan: workspaces over the cap become
   *  read-only (F8-04). False for never-paid accounts (user decision 5):
   *  they only stop growing. */
  readOnlyOverflow: boolean;
}

const LAPSED: ReadonlySet<string> = new Set(['PAST_DUE', 'UNPAID', 'CANCELED', 'PAUSED']);
/** First payment never went through: nothing was bought (review #6). */
const INCOMPLETE: ReadonlySet<string> = new Set(['INCOMPLETE', 'INCOMPLETE_EXPIRED']);

function toDate(v: Date | string | null | undefined): Date | null {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function tierOf(plan: string): PlanTierName {
  return (PLAN_TIER_NAMES as readonly string[]).includes(plan) ? (plan as PlanTierName) : 'FREE';
}

/**
 * `sub` null = never billed: `fallback` plan, active. Rules (F8.md F8-04):
 * - ACTIVE → active (a cancel at period end keeps it active, with `endsAt`).
 * - TRIALING with a paid subscription → trial (Polar charges at its end).
 * - TRIALING or ACTIVE without a paid subscription but with `trialEndsAt`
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
export function effectivePlan(
  sub: PlanSubscriptionInput | null | undefined,
  now: Date = new Date(),
  fallback: PlanTierName = 'FREE',
): EffectivePlan {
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
  const def = PLANS[plan];
  const trialEndsAt = toDate(sub.trialEndsAt);
  const hasPaidSub = !!sub.billingSubscriptionId;
  const localTrial = !hasPaidSub && trialEndsAt !== null && (sub.status === 'TRIALING' || sub.status === 'ACTIVE');
  const everPaid = toDate(sub.everPaidAt) !== null;
  const t = now.getTime();

  if (INCOMPLETE.has(sub.status)) {
    if (trialEndsAt && !hasPaidSub && t < trialEndsAt.getTime()) {
      return { plan, trialEndsAt, endsAt: null, readOnlyOverflow: false, state: 'trial', graceUntil: null, limits: plan };
    }
    return effectivePlan(null, now, fallback);
  }

  const base = { plan, trialEndsAt: null, endsAt: null, readOnlyOverflow: false };

  let lapsedFrom: Date | null = null;
  if (localTrial) {
    if (t < trialEndsAt!.getTime()) {
      return { ...base, state: 'trial', graceUntil: null, trialEndsAt, limits: plan };
    }
    lapsedFrom = trialEndsAt;
  } else if (sub.status === 'TRIALING') {
    return { ...base, state: 'trial', graceUntil: null, trialEndsAt, limits: plan };
  } else if (sub.status === 'ACTIVE' || !LAPSED.has(sub.status)) {
    const endsAt = sub.cancelAtPeriodEnd ? toDate(sub.currentPeriodEnd) : null;
    return { ...base, state: 'active', graceUntil: null, endsAt, limits: plan };
  } else {
    lapsedFrom = toDate(sub.currentPeriodEnd);
  }

  const graceUntil =
    toDate(sub.graceUntil) ??
    (lapsedFrom ? new Date(lapsedFrom.getTime() + PLAN_GRACE_DAYS * DAY_MS) : null);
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
export function planLimit(
  eff: Pick<EffectivePlan, 'limits' | 'state'>,
  key: PlanLimitKey,
  seatQuantity?: number | null,
): number {
  const def = PLANS[eff.limits];
  if (key === 'seats') {
    // Seats bought during a trial count at once (review #3).
    if (eff.state === 'trial') return Math.max(def.trialSeats, def.seats, seatQuantity ?? 0);
    if (seatQuantity != null && eff.state !== 'restricted') return Math.max(seatQuantity, def.seats);
    return def.seats;
  }
  return def[key];
}

/** Can `used` grow by `delta` under `max`? Shrinking is always allowed. */
export function withinLimit(max: number, used: number, delta = 1): boolean {
  if (delta <= 0) return true;
  return used + delta <= max;
}

// ─────────────────────────────────────────────────────────
// Pre-phase-8 shape, derived from the legacy rows.
// ─────────────────────────────────────────────────────────

export interface PlanLimits {
  maxMembers: number;
  maxWorkspaces: number;
}

export const PLAN_LIMITS: Record<'FREE' | 'PRO', PlanLimits> = {
  FREE: {
    maxMembers: PLANS.TEAM_LEGACY_FREE.seats,
    maxWorkspaces: PLANS.TEAM_LEGACY_FREE.workspaces,
  },
  PRO: {
    maxMembers: PLANS.TEAM_LEGACY_PRO.seats,
    maxWorkspaces: PLANS.TEAM_LEGACY_PRO.workspaces,
  },
};
