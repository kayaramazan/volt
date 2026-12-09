export declare const PLAN_TIER_NAMES: readonly ["FREE", "PRO", "BUSINESS", "TEAM_LEGACY_FREE", "TEAM_LEGACY_PRO"];
export type PlanTierName = (typeof PLAN_TIER_NAMES)[number];
/** Mirrors the Prisma `SubscriptionStatus` enum (Stripe's statuses). */
export type PlanSubscriptionStatus = 'ACTIVE' | 'TRIALING' | 'PAST_DUE' | 'CANCELED' | 'INCOMPLETE' | 'INCOMPLETE_EXPIRED' | 'UNPAID' | 'PAUSED';
/** No cap. Never sent over the wire as a number (JSON turns it into null). */
export declare const UNLIMITED: number;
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
    /** Env var names of the Stripe price ids; null = no paid price. */
    priceEnv: {
        month: string | null;
        year: string | null;
    };
}
export type PlanLimitKey = 'seats' | 'teams' | 'workspaces' | 'requestsPerWorkspace' | 'chainBoardsPerWorkspace' | 'mocksPerCollection' | 'publishedDocs';
export declare const PLAN_GRACE_DAYS = 14;
export declare const PLAN_TRIAL_DAYS = 7;
/** Near-limit hint threshold (F8-ui A2): shown at 90% or more. */
export declare const PLAN_NEAR_LIMIT_RATIO = 0.9;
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
export declare const FREE_TEAM: {
    readonly enabled: true;
    readonly seats: 5;
    readonly teams: 1;
};
export declare const PLANS: Record<PlanTierName, PlanDef>;
/** Pre-phase-8 team plan names (Prisma `PlanTier` FREE/PRO on a team-owned
 *  subscription row) mapped to their legacy rows. */
export declare function teamLegacyTier(plan: string): PlanTierName;
export type PlanState = 'active' | 'trial' | 'grace' | 'restricted';
/** The subscription fields the evaluation needs (a plain shape, so it works
 *  on a Prisma row, a JSON payload or a test literal). */
export interface PlanSubscriptionInput {
    plan: PlanTierName | string;
    status: PlanSubscriptionStatus | string;
    /** Local trial (F8-02) or Stripe trial end. */
    trialEndsAt?: Date | string | null;
    /** Set by billing when the account leaves active|trialing. */
    graceUntil?: Date | string | null;
    stripeSubscriptionId?: string | null;
    stripeCustomerId?: string | null;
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
export declare function effectivePlan(sub: PlanSubscriptionInput | null | undefined, now?: Date, fallback?: PlanTierName): EffectivePlan;
/** The numeric cap of `key` for an evaluated plan. `seatQuantity` is the
 *  purchased seat count of a per-seat plan (ignored when unknown). */
export declare function planLimit(eff: Pick<EffectivePlan, 'limits' | 'state'>, key: PlanLimitKey, seatQuantity?: number | null): number;
/** Can `used` grow by `delta` under `max`? Shrinking is always allowed. */
export declare function withinLimit(max: number, used: number, delta?: number): boolean;
export interface PlanLimits {
    maxMembers: number;
    maxWorkspaces: number;
}
export declare const PLAN_LIMITS: Record<'FREE' | 'PRO', PlanLimits>;
