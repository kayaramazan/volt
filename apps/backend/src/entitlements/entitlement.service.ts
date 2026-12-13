import { Injectable } from '@nestjs/common';
import { prisma, PlanTier, type Prisma } from '@volt/db';
import {
  PLANS,
  effectivePlan,
  planLimit,
  teamLegacyTier,
  withinLimit,
  type EffectivePlan,
  type PlanLimitKey,
  type PlanState,
  type PlanTierName,
} from '@volt/shared';
import { AppError } from '../common/app.error';

/** Prisma client or an interactive transaction client. */
export type Db = Prisma.TransactionClient | typeof prisma;

type SubRow = {
  plan: PlanTier;
  status: string;
  billingSubscriptionId: string | null;
  billingCustomerId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  seats: number;
  trialEndsAt: Date | null;
  graceUntil: Date | null;
  /** Set once billing saw ACTIVE: the only "ever paid" signal. */
  everPaidAt?: Date | null;
};

const SUB_SELECT = {
  plan: true,
  status: true,
  billingSubscriptionId: true,
  billingCustomerId: true,
  currentPeriodEnd: true,
  cancelAtPeriodEnd: true,
  seats: true,
  trialEndsAt: true,
  graceUntil: true,
  // Read by effectivePlan as `everPaid` (second review must-fix 1).
  everPaidAt: true,
} as const;

/**
 * A billing account and its evaluated plan. `kind`:
 * - `user`: personal account (personal workspaces), Free when never billed.
 * - `org`: company account (the company's team workspaces).
 * - `team`: a team that has no company yet (rows from before the F8-01
 *   backfill): pre-phase-8 per-team limits from its own subscription row.
 * `scope` comes from the plan: 'team' plans (TEAM_LEGACY_*) count
 * workspaces and seats per team even inside a company.
 */
export interface Account {
  kind: 'user' | 'org' | 'team';
  id: string;
  eff: EffectivePlan;
  seatQuantity: number | null;
}

/** Workspace as `canWrite` needs it. */
export interface WsRef {
  id: string;
  ownerUserId: string | null;
  ownerTeamId: string | null;
  createdAt: Date;
}

/** Account summary of `GET /api/workspaces` (F8-04). */
export interface AccountPlanView {
  plan: PlanTierName;
  state: PlanState;
  graceUntil: string | null;
  trialEndsAt: string | null;
  endsAt: string | null;
  /** Restricted and lapsed from a paid plan: over-cap workspaces are
   *  read-only. False when only growth is refused (never paid). */
  readOnlyOverflow: boolean;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function view(eff: EffectivePlan): AccountPlanView {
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
@Injectable()
export class EntitlementService {
  // ─────────────────────────────────────────────────────────
  // Accounts
  // ─────────────────────────────────────────────────────────

  account(kind: Account['kind'], id: string, sub: SubRow | null, now = new Date()): Account {
    const plan = kind === 'team' && sub ? ({ ...sub, plan: teamLegacyTier(sub.plan) } as SubRow) : sub;
    // A team or company with no subscription row is a migrated Free team
    // (user decision 3): it keeps the pre-phase-8 Free team limits.
    const fallback: PlanTierName = kind === 'user' ? 'FREE' : 'TEAM_LEGACY_FREE';
    return {
      kind,
      id,
      eff: effectivePlan(plan, now, fallback),
      seatQuantity: sub?.seats ?? null,
    };
  }

  async forUser(db: Db, userId: string): Promise<Account> {
    const sub = await db.subscription.findUnique({ where: { userId }, select: SUB_SELECT });
    return this.account('user', userId, sub);
  }

  async forOrg(db: Db, organizationId: string): Promise<Account> {
    const sub = await db.subscription.findUnique({ where: { organizationId }, select: SUB_SELECT });
    return this.account('org', organizationId, sub ?? null);
  }

  /** Account of a team: its company's, else its own legacy row. */
  async forTeam(db: Db, teamId: string): Promise<Account> {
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
  async forWorkspace(db: Db, workspaceId: string): Promise<{ account: Account; ws: WsRef }> {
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
    let account: Account;
    if (ref.ownerUserId) {
      account = this.account('user', ref.ownerUserId, ownerUser?.subscription ?? null);
    } else if (ownerTeam?.organizationId) {
      account = this.account('org', ownerTeam.organizationId, ownerTeam.organization?.subscription ?? null);
    } else {
      account = this.account('team', ref.ownerTeamId!, ownerTeam?.subscription ?? null);
    }
    return { account, ws: ref };
  }

  // ─────────────────────────────────────────────────────────
  // Limits
  // ─────────────────────────────────────────────────────────

  limit(acct: Account, key: PlanLimitKey): number {
    return planLimit(acct.eff, key, acct.seatQuantity);
  }

  /** Boolean plan features. */
  hasFeature(
    acct: Account,
    key: 'auditLog' | 'sharedWorkspaces' | 'collaboration' | 'folderPermissions' | 'forks',
  ): boolean {
    return PLANS[acct.eff.limits][key];
  }

  /** F6: `share` of `GET /api/workspaces`, from the account already resolved (no query). */
  shareFlags(acct: Account, team: boolean): { publish: boolean; folderAcl: boolean; forks: boolean } {
    const def = PLANS[acct.eff.limits];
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
  async publishedDocCount(db: Db, acct: Account, ws: Pick<WsRef, 'ownerTeamId'>): Promise<number> {
    const owner: Prisma.WorkspaceWhereInput =
      acct.kind === 'user'
        ? { ownerUserId: acct.id }
        : acct.kind === 'team' || PLANS[acct.eff.limits].scope === 'team'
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
  async assertCanPublish(db: Db, acct: Account, ws: Pick<WsRef, 'ownerTeamId'>, isNewPage: boolean): Promise<void> {
    const max = this.limit(acct, 'publishedDocs');
    if (max <= 0) throw this.limitError(acct, 'publishedDocs', 0, 0);
    if (!isNewPage) return;
    await this.lockWorkspaceCap(db, acct);
    this.assert(acct, 'publishedDocs', await this.publishedDocCount(db, acct, ws));
  }

  /** 'team' for TEAM_LEGACY_* plans: seat and workspace caps apply per team. */
  seatScope(acct: Account): 'account' | 'team' {
    return PLANS[acct.eff.limits].scope;
  }

  auditRetentionDays(acct: Account): number {
    return PLANS[acct.eff.limits].auditRetentionDays;
  }

  /** F4: change-history retention in days. `eff.limits` keeps the paid plan
   *  through grace, so a downgrade shortens the window only after grace. */
  changeHistoryDays(acct: Account): number {
    return PLANS[acct.eff.limits].changeHistoryDays;
  }

  /** Polar product id of a plan and interval, from the env key in PLANS. */
  priceIdFor(plan: PlanTierName | PlanTier, interval: 'MONTH' | 'YEAR'): string | null {
    const def = PLANS[plan as PlanTierName];
    const key = def ? (interval === 'YEAR' ? def.priceEnv.year : def.priceEnv.month) : null;
    return (key && process.env[key]) || null;
  }

  /**
   * The plan and interval a Polar product pays for on an account of `kind`
   * (F8-02: never from metadata). A person holds Pro, a company Business.
   * A customer can move a subscription to any public product in Polar's
   * customer portal, so the other family is decided here too: a person on a
   * Business product keeps Pro (it costs more than Pro), and a company on a
   * Pro product has not paid for Business and holds no paid plan (FREE).
   * Null for a product that is none of ours: the caller keeps the plan.
   */
  planFromPriceId(
    priceId: string,
    kind: 'user' | 'org',
  ): { plan: PlanTier; interval: 'MONTH' | 'YEAR' } | null {
    for (const sold of ['PRO', 'BUSINESS'] as const) {
      for (const interval of ['MONTH', 'YEAR'] as const) {
        if (this.priceIdFor(sold, interval) !== priceId) continue;
        if (kind === 'user') return { plan: PlanTier.PRO, interval };
        return { plan: sold === 'BUSINESS' ? PlanTier.BUSINESS : PlanTier.FREE, interval };
      }
    }
    return null;
  }

  /** 402 PLAN_LIMIT_EXCEEDED unless `used + delta` fits (shrinking always fits). */
  assert(acct: Account, key: PlanLimitKey, used: number, delta = 1): void {
    const max = this.limit(acct, key);
    if (withinLimit(max, used, delta)) return;
    throw this.limitError(acct, key, max, used);
  }

  limitError(
    acct: Account,
    key: PlanLimitKey | 'sharedWorkspaces' | 'collaboration' | 'folderPermissions',
    max: number,
    used: number,
  ): AppError {
    const plan = acct.eff.limits;
    // Seats can always be bought; other caps only by a bigger plan.
    const upgradable = key === 'seats' || acct.eff.state === 'restricted' || plan !== 'BUSINESS';
    return new AppError(
      'PLAN_LIMIT_EXCEEDED',
      402,
      key === 'collaboration'
        ? 'Comments and presence are part of the Business plan.'
        : key === 'folderPermissions'
          ? 'Folder permissions are part of the Business plan.'
          : key === 'publishedDocs'
            ? max <= 0
              ? 'Published documentation pages are part of the Pro plan.'
              : `Your plan allows ${max} published pages.`
            : `Your plan allows ${max} ${key === 'sharedWorkspaces' ? 'shared workspaces' : key}.`,
      { details: { limit: key, max, used, plan, upgradable } },
    );
  }

  /**
   * F8-04: may this account's workspace be written? False only when the
   * account lapsed from a paid plan past grace (`readOnlyOverflow`):
   * every company workspace, or personal workspaces beyond the Free
   * `workspaces` cap ranked by createdAt (oldest stay writable).
   */
  async canWrite(db: Db, acct: Account, ws: WsRef): Promise<boolean> {
    if (!acct.eff.readOnlyOverflow) return true;
    if (acct.kind !== 'user') return false;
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
  async assertWritable(db: Db, acct: Account, ws: WsRef): Promise<void> {
    if (await this.canWrite(db, acct, ws)) return;
    throw new AppError('PLAN_READ_ONLY', 403, undefined, { workspaceId: ws.id });
  }

  /**
   * Account-level write check (review deviation 1): a restricted company
   * (`readOnlyOverflow`) refuses invites and new teams with the same 403
   * PLAN_READ_ONLY. Personal accounts are checked per workspace instead.
   */
  assertAccountWritable(acct: Account): void {
    if (acct.kind === 'user' || !acct.eff.readOnlyOverflow) return;
    throw new AppError('PLAN_READ_ONLY', 403, undefined, { accountId: acct.id });
  }

  /** Live workspaces counted against `workspaces` for this account (per
   *  team for 'team'-scope plans, given the team). */
  async workspaceCount(db: Db, acct: Account, teamId?: string): Promise<number> {
    if (acct.kind === 'user') {
      return db.workspace.count({ where: { ownerUserId: acct.id, deletedAt: null } });
    }
    if (acct.kind === 'team' || PLANS[acct.eff.limits].scope === 'team') {
      return db.workspace.count({ where: { ownerTeamId: teamId ?? acct.id, deletedAt: null } });
    }
    return db.workspace.count({
      where: { deletedAt: null, ownerTeam: { organizationId: acct.id } },
    });
  }

  /** Serialise workspace-cap checks per billing account (review #9): two
   *  concurrent creates cannot both pass at `max - 1`. Needs a transaction. */
  private async lockWorkspaceCap(db: Db, acct: Account): Promise<void> {
    if (!('$executeRaw' in db)) return;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ws_cap:${acct.kind}:${acct.id}`}::text))`;
  }

  /** Gate for a new (or moved-in) workspace: shared-workspace feature for
   *  team workspaces, then the `workspaces` cap. Pass the transaction that
   *  also writes the workspace: the per-account lock is held until it commits. */
  async assertCanAddWorkspaceTo(
    db: Db,
    target: { userId: string } | { teamId: string },
  ): Promise<void> {
    if ('userId' in target) {
      const acct = await this.forUser(db, target.userId);
      await this.lockWorkspaceCap(db, acct);
      this.assert(acct, 'workspaces', await this.workspaceCount(db, acct));
      return;
    }
    const acct = await this.forTeam(db, target.teamId);
    await this.lockWorkspaceCap(db, acct);
    this.assertAccountWritable(acct);
    if (!PLANS[acct.eff.limits].sharedWorkspaces) {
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
  async memberUsage(teamId: string): Promise<{
    plan: PlanTier;
    limit: number;
    members: number;
    pendingInvites: number;
    totalSlotsUsed: number;
  }> {
    const acct = await this.forTeam(prisma, teamId);
    const [members, pendingInvites] = await Promise.all([
      prisma.teamMember.count({ where: { teamId } }),
      prisma.teamInvite.count({
        where: { teamId, acceptedAt: null, expiresAt: { gt: new Date() } },
      }),
    ]);
    return {
      plan: acct.eff.plan as PlanTier,
      limit: this.limit(acct, 'seats'),
      members,
      pendingInvites,
      totalSlotsUsed: members + pendingInvites,
    };
  }

  async workspaceUsage(teamId: string): Promise<{
    plan: PlanTier;
    limit: number;
    workspaces: number;
  }> {
    const acct = await this.forTeam(prisma, teamId);
    const workspaces = await this.workspaceCount(prisma, acct, teamId);
    return {
      plan: acct.eff.plan as PlanTier,
      limit: this.limit(acct, 'workspaces'),
      workspaces,
    };
  }

  /** Throws PLAN_LIMIT_EXCEEDED if a new workspace would push the team
   *  past its workspace cap. */
  async assertCanAddWorkspace(teamId: string): Promise<void> {
    await this.assertCanAddWorkspaceTo(prisma, { teamId });
  }

  // ─────────────────────────────────────────────────────────
  // Workspace list (F8-04)
  // ─────────────────────────────────────────────────────────

  /** `account` object of `GET /api/workspaces`. */
  async accountView(
    userId: string,
    personal: Account,
  ): Promise<{
    personal: AccountPlanView;
    company?: AccountPlanView & { id: string; name: string; role: 'OWNER' | 'ADMIN' | 'MEMBER' };
  }> {
    const m = await prisma.organizationMember.findUnique({
      where: { userId },
      select: {
        role: true,
        organization: {
          select: { id: true, name: true, deletedAt: true, subscription: { select: SUB_SELECT } },
        },
      },
    });
    const out: Awaited<ReturnType<EntitlementService['accountView']>> = { personal: view(personal.eff) };
    if (m && !m.organization.deletedAt) {
      const org = this.account('org', m.organization.id, m.organization.subscription ?? null);
      out.company = { id: m.organization.id, name: m.organization.name, role: m.role, ...view(org.eff) };
    }
    return out;
  }

  /** Account of a team-owned workspace row from the list query (no extra
   *  query): its company's subscription, else the team's own. */
  teamAccountFromRow(team: {
    id: string;
    organizationId: string | null;
    subscription: SubRow | null;
    organization: { subscription: SubRow | null } | null;
  }): Account {
    if (team.organizationId) {
      return this.account('org', team.organizationId, team.organization?.subscription ?? null);
    }
    return this.account('team', team.id, team.subscription);
  }

  static readonly SUB_SELECT = SUB_SELECT;
}
