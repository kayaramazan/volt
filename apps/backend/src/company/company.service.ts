// F8-01 companies: one company per user, company roles for management only
// (content access stays on TeamMember), invites with the one-company rule,
// remove / leave / transfer / delete. Every write and its audit row share one
// transaction (F8-08). Plan limits go through EntitlementService only.
import { Injectable, Optional } from '@nestjs/common';
import { nanoid } from 'nanoid';
import {
  prisma,
  Prisma,
  AuditAction,
  OrgRole,
  TeamRole,
  type Organization,
  type OrganizationMember,
  type TeamInvite,
} from '@volt/db';
import type { InviteMailResult } from '@volt/shared';

import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { MailService } from '../mail/mail.service';
import { AuditService } from '../audit/audit.service';
import { EntitlementService, type Account } from '../entitlements/entitlement.service';
import { summarize, trialFields, hasLiveStripeSubscription } from '../billing/account';
import { AccountNotifier } from './account-notifier';

type Tx = Prisma.TransactionClient;

export const COMPANY_PAGE = 50;
const INVITE_EXPIRY_DAYS = 7;
const DAY_MS = 86_400_000;
const MANAGERS: readonly OrgRole[] = [OrgRole.OWNER, OrgRole.ADMIN];

/** Case-insensitive, whitespace-tolerant email comparison. */
export function emailsMatch(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function isUniqueViolation(e: unknown, field: string): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return false;
  const target = (e.meta as { target?: unknown } | undefined)?.target;
  const list = Array.isArray(target) ? target : [String(target ?? '')];
  return list.some((t) => String(t).includes(field));
}

/** Opaque cursor `<joinedAt ms>_<userId>` for the members list. */
export function encodeMemberCursor(joinedAt: Date, userId: string): string {
  return Buffer.from(`${joinedAt.getTime()}_${userId}`, 'utf8').toString('base64url');
}
export function decodeMemberCursor(cursor?: string | null): { joinedAt: Date; id: string } | null {
  if (!cursor) return null;
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const sep = raw.indexOf('_');
  const ms = Number(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  if (sep < 1 || !Number.isFinite(ms) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { joinedAt: new Date(ms), id };
}

export interface SeatUsage {
  members: number;
  guests: number;
  pendingInvites: number;
  used: number;
}

export interface CompanyInviteInput {
  email: string;
  orgRole?: 'MEMBER' | 'ADMIN';
  teamId?: string;
  teamRole?: 'EDITOR' | 'VIEWER';
}

@Injectable()
export class CompanyService {
  /** Resend: 1 per invite per 60 s, 20 per actor per hour (bounded, no timer). */
  readonly resendPerInvite = new FixedWindowLimiter({ max: 1, windowMs: 60_000, maxKeys: 2_000 });
  readonly resendPerActor = new FixedWindowLimiter({ max: 20, windowMs: 60 * 60 * 1000, maxKeys: 2_000 });

  private readonly mail: MailService;
  private readonly audit: AuditService;
  private readonly entitlements: EntitlementService;
  private readonly notifier: AccountNotifier;

  // Optional deps keep `new CompanyService()` working in tests.
  constructor(
    @Optional() mail?: MailService,
    @Optional() audit?: AuditService,
    @Optional() entitlements?: EntitlementService,
    @Optional() notifier?: AccountNotifier,
  ) {
    this.mail = mail ?? MailService.disabled();
    this.audit = audit ?? new AuditService();
    this.entitlements = entitlements ?? new EntitlementService();
    this.notifier = notifier ?? new AccountNotifier();
  }

  /** After commit: SSE `account` event for the company's open workspaces. */
  private notifyOrg(orgId: string) {
    return this.notifier.notify({ organizationId: orgId });
  }

  // ─────────────────────────────────────────────────────────
  // Membership and roles
  // ─────────────────────────────────────────────────────────

  /** The caller's membership in a live company; 404 when none. */
  async membership(userId: string, orgId: string, tx: Tx = prisma): Promise<OrganizationMember & { organization: Organization }> {
    const m = await tx.organizationMember.findUnique({
      where: { userId },
      include: { organization: true },
    });
    if (!m || m.organizationId !== orgId || m.organization.deletedAt) {
      throw new AppError('NOT_COMPANY_MEMBER', 404);
    }
    return m;
  }

  /** 404 for non-members, 403 COMPANY_ROLE when the role is not in `roles`. */
  async assertRole(userId: string, orgId: string, roles: readonly OrgRole[], tx: Tx = prisma) {
    const m = await this.membership(userId, orgId, tx);
    if (!roles.includes(m.role)) throw new AppError('COMPANY_ROLE', 403);
    return m;
  }

  /** The user's live company membership, or null. */
  async companyOf(userId: string, tx: Tx = prisma) {
    const m = await tx.organizationMember.findUnique({
      where: { userId },
      include: { organization: true },
    });
    return m && !m.organization.deletedAt ? m : null;
  }

  private async alreadyInCompany(userId: string): Promise<AppError> {
    const m = await this.companyOf(userId);
    return new AppError('ALREADY_IN_COMPANY', 409, undefined, m ? { company: m.organization.name } : undefined);
  }

  /** Phase 7 hook: domain restriction and SCIM go here. Every invite and join passes it. */
  assertInviteAllowed(_org: Organization, _email: string): void {}

  /** Serialises role and membership changes of one company (transfer,
   *  role change, remove, leave): checks re-run under it (QA D1). */
  private async lockMembers(tx: Tx, orgId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_members:${orgId}`}::text))`;
  }

  /** Seats used for a new invite. TEAM_LEGACY_* plans cap seats per team. */
  private async seatsUsedFor(tx: Tx, acct: Account, orgId: string, teamId: string | null): Promise<number> {
    if (teamId && this.entitlements.seatScope(acct) === 'team') return this.teamSeatUsage(tx, teamId);
    return (await this.seatUsage(orgId, tx)).used;
  }

  private async retention(orgId: string, tx: Tx): Promise<number> {
    return this.entitlements.auditRetentionDays(await this.entitlements.forOrg(tx, orgId));
  }

  private async log(
    tx: Tx,
    orgId: string,
    actorId: string | null,
    action: AuditAction,
    metadata: Prisma.InputJsonValue = {},
    teamId: string | null = null,
  ) {
    await this.audit.recordOrg(tx, { organizationId: orgId, teamId, actorId, action, metadata }, await this.retention(orgId, tx));
  }

  // ─────────────────────────────────────────────────────────
  // Create (POST /orgs, and POST /teams for callers in no company)
  // ─────────────────────────────────────────────────────────

  /** New company with the caller as OWNER and a 7-day local Business trial. */
  async create(userId: string, name: string) {
    try {
      return await prisma.$transaction((tx) => this.createTx(tx, userId, name));
    } catch (e) {
      if (isUniqueViolation(e, 'user_id')) throw await this.alreadyInCompany(userId);
      throw e;
    }
  }

  async createTx(tx: Tx, userId: string, name: string) {
    const now = new Date();
    const org = await tx.organization.create({ data: { name, ownerId: userId } });
    await tx.organizationMember.create({ data: { organizationId: org.id, userId, role: OrgRole.OWNER } });
    const sub = await tx.subscription.create({ data: { organizationId: org.id, ...trialFields('org', now) } });
    await this.log(tx, org.id, userId, AuditAction.COMPANY_CREATED, { name });
    await this.log(tx, org.id, userId, AuditAction.TRIAL_STARTED, {
      plan: sub.plan,
      trialEndsAt: sub.trialEndsAt!.toISOString(),
    });
    return org;
  }

  /**
   * Old-desktop `POST /teams` (F8-01): company OWNER/ADMIN → the team goes
   * into their company; no company → a company with the team's name is
   * created (trial starts); company MEMBER → 403 COMPANY_ROLE.
   */
  async createTeamForCaller(userId: string, name: string) {
    const m = await this.companyOf(userId);
    if (m) return this.createTeam(userId, m.organizationId, name);
    try {
      return await prisma.$transaction(async (tx) => {
        const org = await this.createTx(tx, userId, name);
        return this.createTeamTx(tx, userId, org.id, name);
      });
    } catch (e) {
      if (isUniqueViolation(e, 'user_id')) {
        // Joined a company between the read and the insert: retry as a member of it.
        const now = await this.companyOf(userId);
        if (now) return this.createTeam(userId, now.organizationId, name);
      }
      throw e;
    }
  }

  // ─────────────────────────────────────────────────────────
  // Read
  // ─────────────────────────────────────────────────────────

  async seatUsage(orgId: string, tx: Tx = prisma): Promise<SeatUsage> {
    const now = new Date();
    // Counted people are found from the company's member and team rows; their
    // e-mails come from users by primary key, so no call scans `users`
    // (second review should-fix 5; e-mails are stored as typed).
    const [row] = await tx.$queryRaw<{ members: number; guests: number; pending: number }[]>`
      WITH members AS (
        SELECT m.user_id FROM organization_members m WHERE m.organization_id = ${orgId}::uuid
      ), guests AS (
        SELECT DISTINCT tm.user_id
          FROM team_members tm JOIN teams t ON t.id = tm.team_id
         WHERE t.organization_id = ${orgId}::uuid
           AND tm.user_id NOT IN (SELECT user_id FROM members)
      ), counted_emails AS (
        SELECT lower(trim(u.email)) AS email
          FROM (SELECT user_id FROM members UNION ALL SELECT user_id FROM guests) c
          JOIN users u ON u.id = c.user_id
      )
      SELECT
        (SELECT count(*)::int FROM members) AS members,
        (SELECT count(*)::int FROM guests) AS guests,
        -- Review #8: an invite to someone already counted (member or guest) adds no seat.
        (SELECT count(DISTINCT lower(trim(i.email)))::int
           FROM team_invites i LEFT JOIN teams t ON t.id = i.team_id
          WHERE i.accepted_at IS NULL AND i.expires_at > ${now}
            AND (i.organization_id = ${orgId}::uuid OR t.organization_id = ${orgId}::uuid)
            AND lower(trim(i.email)) NOT IN (SELECT email FROM counted_emails)) AS pending`;
    const members = row?.members ?? 0;
    const guests = row?.guests ?? 0;
    const pending = row?.pending ?? 0;
    return { members, guests, pendingInvites: pending, used: members + guests + pending };
  }

  /** Per-team seats (legacy plans): team members + pending team invites by email. */
  async teamSeatUsage(tx: Tx, teamId: string): Promise<number> {
    const now = new Date();
    const [row] = await tx.$queryRaw<{ used: number }[]>`
      SELECT
        (SELECT count(*)::int FROM team_members WHERE team_id = ${teamId}::uuid) +
        (SELECT count(DISTINCT lower(trim(i.email)))::int FROM team_invites i
          WHERE i.team_id = ${teamId}::uuid AND i.accepted_at IS NULL AND i.expires_at > ${now}
            AND NOT EXISTS (SELECT 1 FROM team_members tm JOIN users u ON u.id = tm.user_id
                             WHERE tm.team_id = ${teamId}::uuid
                               AND lower(trim(u.email)) = lower(trim(i.email)))) AS used`;
    return row?.used ?? 0;
  }

  async teamCount(orgId: string, tx: Tx = prisma): Promise<number> {
    return tx.team.count({ where: { organizationId: orgId } });
  }

  /** GET /orgs/:id. Members see name, plan and their own teams; owners and admins also usage. */
  async overview(userId: string, orgId: string) {
    const m = await this.membership(userId, orgId);
    const org = m.organization;
    const sub = await prisma.subscription.findUnique({ where: { organizationId: orgId } });
    const billing = summarize(sub);
    const base = {
      id: org.id,
      name: org.name,
      role: m.role,
      ownerId: org.ownerId,
      createdAt: org.createdAt,
      plan: billing.plan,
      state: billing.state,
      graceUntil: billing.graceUntil,
      trialEndsAt: billing.trialEndsAt,
      endsAt: billing.endsAt,
      readOnlyOverflow: billing.readOnlyOverflow,
      everPaid: billing.everPaid,
    };
    if (!MANAGERS.includes(m.role)) return base;

    const [acct, seats, teams, workspaces, largest] = await Promise.all([
      this.entitlements.forOrg(prisma, orgId),
      this.seatUsage(orgId),
      this.teamCount(orgId),
      prisma.workspace.count({ where: { deletedAt: null, ownerTeam: { organizationId: orgId } } }),
      this.largestWorkspace(orgId),
    ]);
    const lim = (k: Parameters<EntitlementService['limit']>[1]) => this.entitlements.limit(acct, k);
    const [maxSeats, maxTeams, maxWs, maxReq, maxChains] = [
      lim('seats'),
      lim('teams'),
      lim('workspaces'),
      lim('requestsPerWorkspace'),
      lim('chainBoardsPerWorkspace'),
    ];
    // Infinity is not JSON; an unlimited cap goes out as null.
    const cap = (n: number) => (Number.isFinite(n) ? n : null);
    return {
      ...base,
      billing,
      usage: {
        // 'team' = TEAM_LEGACY_* plan: seat and workspace caps apply per team.
        scope: this.entitlements.seatScope(acct),
        seats: { used: seats.used, max: cap(maxSeats), members: seats.members, guests: seats.guests, pendingInvites: seats.pendingInvites },
        teams: { used: teams, max: cap(maxTeams) },
        workspaces: { used: workspaces, max: cap(maxWs) },
        largestWorkspace: {
          requests: { used: largest.requests, max: cap(maxReq) },
          chainBoards: { used: largest.chainBoards, max: cap(maxChains) },
        },
      },
    };
  }

  /** Largest live request and chain-board counts over the company's live workspaces. */
  private async largestWorkspace(orgId: string): Promise<{ requests: number; chainBoards: number }> {
    const [row] = await prisma.$queryRaw<{ requests: number | null; boards: number | null }[]>`
      SELECT
        (SELECT max(c)::int FROM (
           SELECT count(*) AS c FROM api_requests r
             JOIN workspaces w ON w.id = r.workspace_id
             JOIN teams t ON t.id = w.owner_team_id
            WHERE t.organization_id = ${orgId}::uuid AND w.deleted_at IS NULL AND r.deleted_at IS NULL
            GROUP BY r.workspace_id) x) AS requests,
        (SELECT max(c)::int FROM (
           SELECT count(*) AS c FROM chain_boards b
             JOIN workspaces w ON w.id = b.workspace_id
             JOIN teams t ON t.id = w.owner_team_id
            WHERE t.organization_id = ${orgId}::uuid AND w.deleted_at IS NULL AND b.deleted_at IS NULL
            GROUP BY b.workspace_id) y) AS boards`;
    return { requests: row?.requests ?? 0, chainBoards: row?.boards ?? 0 };
  }

  /**
   * GET /orgs/:id/members — owners and admins. Company members plus guests
   * (people with a seat in a company team who belong to another company or
   * none), 50 per page by (joinedAt, userId), each with their company teams.
   */
  async members(userId: string, orgId: string, cursor?: string | null) {
    await this.assertRole(userId, orgId, MANAGERS);
    const after = decodeMemberCursor(cursor);
    const afterSql = after
      ? Prisma.sql`WHERE (x.joined_at, x.user_id) > (${after.joinedAt}, ${after.id}::uuid)`
      : Prisma.empty;
    const rows = await prisma.$queryRaw<
      { user_id: string; name: string; email: string; role: OrgRole | null; joined_at: Date; guest: boolean }[]
    >`
      SELECT x.user_id, u.name, u.email, x.role, x.joined_at, x.guest FROM (
        SELECT m.user_id, m.role, m.joined_at, false AS guest
          FROM organization_members m WHERE m.organization_id = ${orgId}::uuid
        UNION ALL
        SELECT tm.user_id, NULL::"OrgRole", min(tm.joined_at), true
          FROM team_members tm JOIN teams t ON t.id = tm.team_id
         WHERE t.organization_id = ${orgId}::uuid
           AND NOT EXISTS (SELECT 1 FROM organization_members m2
                            WHERE m2.user_id = tm.user_id AND m2.organization_id = ${orgId}::uuid)
         GROUP BY tm.user_id
      ) x JOIN users u ON u.id = x.user_id
      ${afterSql}
      ORDER BY x.joined_at, x.user_id
      LIMIT ${COMPANY_PAGE + 1}`;
    const page = rows.slice(0, COMPANY_PAGE);
    const teamRows = page.length
      ? await prisma.teamMember.findMany({
          where: { userId: { in: page.map((r) => r.user_id) }, team: { organizationId: orgId } },
          select: { userId: true, role: true, team: { select: { id: true, name: true } } },
        })
      : [];
    const last = page[page.length - 1];
    return {
      members: page.map((r) => ({
        userId: r.user_id,
        name: r.name,
        email: r.email,
        role: r.role,
        joinedAt: r.joined_at,
        guest: r.guest,
        teams: teamRows
          .filter((t) => t.userId === r.user_id)
          .map((t) => ({ id: t.team.id, name: t.team.name, role: t.role })),
      })),
      nextCursor: rows.length > COMPANY_PAGE && last ? encodeMemberCursor(last.joined_at, last.user_id) : null,
    };
  }

  private pendingInviteWhere(orgId: string, now = new Date()): Prisma.TeamInviteWhereInput {
    return {
      acceptedAt: null,
      expiresAt: { gt: now },
      OR: [{ organizationId: orgId }, { team: { organizationId: orgId } }],
    };
  }

  /** GET /orgs/:id/invites — owners and admins; pending, 50 per page, newest first. Codes only for these roles. */
  async invites(userId: string, orgId: string, cursor?: string | null) {
    await this.assertRole(userId, orgId, MANAGERS);
    const rows = await prisma.teamInvite.findMany({
      where: this.pendingInviteWhere(orgId),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: COMPANY_PAGE + 1,
      ...(cursor && /^[0-9a-f-]{36}$/i.test(cursor) ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { team: { select: { id: true, name: true } } },
    });
    const page = rows.slice(0, COMPANY_PAGE);
    return {
      invites: page.map((i) => ({
        id: i.id,
        email: i.email,
        orgRole: i.orgRole ?? OrgRole.MEMBER,
        team: i.team,
        teamRole: i.teamId ? i.role : null,
        expiresAt: i.expiresAt,
        createdAt: i.createdAt,
        link: this.mail.link('invite', i.code),
      })),
      nextCursor: rows.length > COMPANY_PAGE ? page[page.length - 1]!.id : null,
    };
  }

  /** GET /orgs/:id/teams — owners and admins see every team (metadata only); members their own. */
  async teams(userId: string, orgId: string) {
    const m = await this.membership(userId, orgId);
    const all = MANAGERS.includes(m.role);
    const teams = await prisma.team.findMany({
      where: { organizationId: orgId, ...(all ? {} : { members: { some: { userId } } }) },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        ownerId: true,
        createdAt: true,
        members: { where: { userId }, select: { role: true } },
        _count: { select: { members: true, workspaces: { where: { deletedAt: null } } } },
      },
    });
    const max = this.entitlements.limit(await this.entitlements.forOrg(prisma, orgId), 'teams');
    return {
      teams: teams.map((t) => ({
        id: t.id,
        name: t.name,
        ownerId: t.ownerId,
        createdAt: t.createdAt,
        myRole: t.members[0]?.role ?? null,
        memberCount: t._count.members,
        workspaceCount: t._count.workspaces,
      })),
      max: Number.isFinite(max) ? max : null,
    };
  }

  /** GET /orgs/:id/teams/:teamId — members and workspace names, never content. */
  async teamDetail(userId: string, orgId: string, teamId: string) {
    const m = await this.membership(userId, orgId);
    const team = await prisma.team.findFirst({
      where: { id: teamId, organizationId: orgId },
      select: {
        id: true,
        name: true,
        ownerId: true,
        createdAt: true,
        members: {
          orderBy: { joinedAt: 'asc' },
          select: { role: true, joinedAt: true, user: { select: { id: true, name: true, email: true } } },
        },
        workspaces: { where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!team) throw new AppError('NOT_TEAM_MEMBER', 404);
    if (!MANAGERS.includes(m.role) && !team.members.some((x) => x.user.id === userId)) {
      throw new AppError('NOT_TEAM_MEMBER', 404);
    }
    return team;
  }

  // ─────────────────────────────────────────────────────────
  // Company settings
  // ─────────────────────────────────────────────────────────

  async rename(userId: string, orgId: string, name: string) {
    await this.assertRole(userId, orgId, [OrgRole.OWNER]);
    return prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({ where: { id: orgId }, data: { name } });
      await this.log(tx, orgId, userId, AuditAction.COMPANY_RENAMED, { name });
      return { id: org.id, name: org.name };
    });
  }

  /** Owner only. The new owner must be a company ADMIN; the old owner becomes ADMIN. */
  async transferOwnership(userId: string, orgId: string, newOwnerId: string) {
    await this.assertRole(userId, orgId, [OrgRole.OWNER]);
    if (newOwnerId === userId) {
      throw new AppError('CANNOT_REMOVE_COMPANY_OWNER', 400, 'You already own this company. Pick an admin.');
    }
    await prisma.$transaction(async (tx) => {
      await this.lockMembers(tx, orgId);
      await this.assertRole(userId, orgId, [OrgRole.OWNER], tx);
      const target = await tx.organizationMember.findUnique({ where: { userId: newOwnerId } });
      if (!target || target.organizationId !== orgId) throw new AppError('NOT_COMPANY_MEMBER', 404);
      if (target.role !== OrgRole.ADMIN) {
        throw new AppError('COMPANY_ROLE', 409, 'Ownership can only go to a company admin.');
      }
      await tx.organization.update({ where: { id: orgId }, data: { ownerId: newOwnerId } });
      await tx.organizationMember.update({ where: { userId: newOwnerId }, data: { role: OrgRole.OWNER } });
      await tx.organizationMember.update({ where: { userId }, data: { role: OrgRole.ADMIN } });
      await this.log(tx, orgId, userId, AuditAction.COMPANY_OWNERSHIP_TRANSFERRED, {
        newOwnerId,
        previousOwnerId: userId,
      });
    });
    await this.notifyOrg(orgId);
  }

  /**
   * Owner only, and only without a live Stripe subscription. Team workspaces
   * are soft-deleted like a team delete (30-day recovery, moved to the
   * deleting owner), teams and invites go, member rows go (so people can
   * join another company), the company row is soft-deleted and keeps its log.
   */
  async remove(userId: string, orgId: string) {
    await this.assertRole(userId, orgId, [OrgRole.OWNER]);
    const sub = await prisma.subscription.findUnique({ where: { organizationId: orgId } });
    if (hasLiveStripeSubscription(sub)) throw new AppError('SUBSCRIPTION_ACTIVE', 409);
    const now = new Date();
    const live = await prisma.workspace.findMany({
      where: { deletedAt: null, ownerTeam: { organizationId: orgId } },
      select: { id: true },
    });
    await prisma.$transaction(async (tx) => {
      const teams = await tx.team.findMany({ where: { organizationId: orgId }, select: { id: true } });
      const teamIds = teams.map((t) => t.id);
      await tx.workspace.updateMany({
        where: { ownerTeamId: { in: teamIds }, deletedAt: null },
        data: { ownerTeamId: null, ownerUserId: userId, deletedAt: now },
      });
      await tx.workspace.updateMany({
        where: { ownerTeamId: { in: teamIds } },
        data: { ownerTeamId: null, ownerUserId: userId },
      });
      await tx.team.deleteMany({ where: { id: { in: teamIds } } });
      await tx.teamInvite.deleteMany({ where: { organizationId: orgId } });
      await tx.organizationMember.deleteMany({ where: { organizationId: orgId } });
      await tx.organization.update({ where: { id: orgId }, data: { deletedAt: now } });
      await this.log(tx, orgId, userId, AuditAction.COMPANY_DELETED, { teams: teamIds.length });
    });
    await this.notifier.notify({ workspaceIds: live.map((w) => w.id) });
  }

  // ─────────────────────────────────────────────────────────
  // Members
  // ─────────────────────────────────────────────────────────

  /** Owner sets any non-owner to ADMIN or MEMBER; an admin may too (F8-ui B1). */
  async setRole(userId: string, orgId: string, targetId: string, role: 'ADMIN' | 'MEMBER') {
    await this.assertRole(userId, orgId, MANAGERS);
    const res = await prisma.$transaction(async (tx) => {
      await this.lockMembers(tx, orgId);
      await this.assertRole(userId, orgId, MANAGERS, tx);
      const target = await tx.organizationMember.findUnique({ where: { userId: targetId } });
      if (!target || target.organizationId !== orgId) throw new AppError('NOT_COMPANY_MEMBER', 404);
      if (target.role === OrgRole.OWNER) throw new AppError('CANNOT_REMOVE_COMPANY_OWNER', 409);
      if (target.role === role) return { userId: targetId, role, changed: false };
      await tx.organizationMember.update({ where: { userId: targetId }, data: { role } });
      await this.log(tx, orgId, userId, AuditAction.COMPANY_ROLE_CHANGED, {
        targetUserId: targetId,
        fromRole: target.role,
        toRole: role,
      });
      return { userId: targetId, role, changed: true };
    });
    if (res.changed) await this.notifyOrg(orgId);
    return { userId: res.userId, role: res.role };
  }

  /**
   * Owner or admin removes a member or a guest. Their team seats in every
   * company team go, invites they sent are revoked; desktops learn it via
   * the F2 WORKSPACE_NOT_FOUND path. The owner cannot be removed.
   */
  async removeMember(userId: string, orgId: string, targetId: string) {
    if (targetId === userId) return this.leave(userId, orgId);
    await this.assertRole(userId, orgId, MANAGERS);
    await prisma.$transaction(async (tx) => {
      await this.lockMembers(tx, orgId);
      await this.assertRole(userId, orgId, MANAGERS, tx);
      const target = await tx.organizationMember.findUnique({ where: { userId: targetId } });
      const isMember = target?.organizationId === orgId;
      if (isMember && target!.role === OrgRole.OWNER) throw new AppError('CANNOT_REMOVE_COMPANY_OWNER', 409);
      const removedSeats = await this.detach(tx, orgId, targetId, isMember);
      if (!isMember && removedSeats === 0) throw new AppError('NOT_COMPANY_MEMBER', 404);
      await this.log(tx, orgId, userId, AuditAction.COMPANY_MEMBER_REMOVED, {
        targetUserId: targetId,
        guest: !isMember,
      });
    });
    await this.evictFromOrgTeams(targetId, orgId);
    await this.notifyOrg(orgId);
  }

  /** POST /orgs/:id/leave — any member but the owner (who transfers first). */
  async leave(userId: string, orgId: string) {
    const m = await this.membership(userId, orgId);
    if (m.role === OrgRole.OWNER) throw new AppError('CANNOT_REMOVE_COMPANY_OWNER', 409);
    await prisma.$transaction(async (tx) => {
      // Re-checked under the lock: a transfer to this user may have just committed.
      await this.lockMembers(tx, orgId);
      const now = await this.membership(userId, orgId, tx);
      if (now.role === OrgRole.OWNER) throw new AppError('CANNOT_REMOVE_COMPANY_OWNER', 409);
      await this.detach(tx, orgId, userId, true);
      await this.log(tx, orgId, userId, AuditAction.COMPANY_MEMBER_REMOVED, {
        targetUserId: userId,
        selfRemoval: true,
      });
    });
    await this.evictFromOrgTeams(userId, orgId);
    await this.notifyOrg(orgId);
  }

  /** F5: close the user's open streams of every team of the company (they lost their seats). */
  private async evictFromOrgTeams(userId: string, orgId: string): Promise<void> {
    const teams = await prisma.team.findMany({ where: { organizationId: orgId }, select: { id: true } });
    await this.notifier.evictFromTeams(userId, teams.map((t) => t.id));
  }

  /**
   * Removes the user's seats in the company's teams (and the membership row).
   * A team whose owner leaves goes to the company owner, so no team is left
   * without an OWNER. Returns the number of team seats removed.
   */
  private async detach(tx: Tx, orgId: string, targetId: string, isMember: boolean): Promise<number> {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
    const teams = await tx.team.findMany({ where: { organizationId: orgId }, select: { id: true, ownerId: true } });
    const teamIds = teams.map((t) => t.id);
    const removed = await tx.teamMember.deleteMany({ where: { userId: targetId, teamId: { in: teamIds } } });
    for (const t of teams) {
      const owners = await tx.teamMember.count({ where: { teamId: t.id, role: TeamRole.OWNER } });
      if (t.ownerId !== targetId && owners > 0) continue;
      await tx.teamMember.upsert({
        where: { teamId_userId: { teamId: t.id, userId: org.ownerId } },
        create: { teamId: t.id, userId: org.ownerId, role: TeamRole.OWNER },
        update: { role: TeamRole.OWNER },
      });
      await tx.team.update({ where: { id: t.id }, data: { ownerId: org.ownerId } });
    }
    await tx.teamInvite.deleteMany({
      where: {
        createdBy: targetId,
        acceptedAt: null,
        OR: [{ organizationId: orgId }, { teamId: { in: teamIds } }],
      },
    });
    if (isMember) await tx.organizationMember.deleteMany({ where: { organizationId: orgId, userId: targetId } });
    return removed.count;
  }

  // ─────────────────────────────────────────────────────────
  // Teams (owners and admins manage every company team)
  // ─────────────────────────────────────────────────────────

  async createTeam(userId: string, orgId: string, name: string) {
    return prisma.$transaction(async (tx) => {
      const m = await this.membership(userId, orgId, tx);
      if (!MANAGERS.includes(m.role)) throw new AppError('COMPANY_ROLE', 403);
      return this.createTeamTx(tx, userId, orgId, name);
    });
  }

  private async createTeamTx(tx: Tx, userId: string, orgId: string, name: string) {
    // Serialise team creation per company so two parallel creates can't both pass the cap.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_teams:${orgId}`}::text))`;
    const acct = await this.entitlements.forOrg(tx, orgId);
    this.entitlements.assertAccountWritable(acct);
    this.entitlements.assert(acct, 'teams', await this.teamCount(orgId, tx), 1);
    const team = await tx.team.create({ data: { name, ownerId: userId, organizationId: orgId } });
    await tx.teamMember.create({ data: { teamId: team.id, userId, role: TeamRole.OWNER } });
    await this.log(tx, orgId, userId, AuditAction.TEAM_CREATED, { name }, team.id);
    return team;
  }

  private async companyTeam(tx: Tx, orgId: string, teamId: string) {
    const team = await tx.team.findFirst({ where: { id: teamId, organizationId: orgId } });
    if (!team) throw new AppError('NOT_TEAM_MEMBER', 404);
    return team;
  }

  async renameTeam(userId: string, orgId: string, teamId: string, name: string) {
    await this.assertRole(userId, orgId, MANAGERS);
    return prisma.$transaction(async (tx) => {
      await this.companyTeam(tx, orgId, teamId);
      const team = await tx.team.update({ where: { id: teamId }, data: { name } });
      await this.log(tx, orgId, userId, AuditAction.TEAM_RENAMED, { name }, teamId);
      return { id: team.id, name: team.name };
    });
  }

  /**
   * Same as a team delete: workspaces soft-deleted (30 days) and moved to the
   * actor. Company OWNER, or an OWNER of that team; a company admin who is
   * not a team owner cannot delete it (lead ruling, defect round 1).
   */
  async deleteTeam(userId: string, orgId: string, teamId: string) {
    const m = await this.membership(userId, orgId);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const team = await this.companyTeam(tx, orgId, teamId);
      if (m.role !== OrgRole.OWNER) {
        const seat = await tx.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } } });
        if (seat?.role !== TeamRole.OWNER) throw new AppError('COMPANY_ROLE', 403, 'Only the company owner or a team owner can delete this team.');
      }
      await this.log(tx, orgId, userId, AuditAction.TEAM_DELETED, { teamId, name: team.name });
      await tx.workspace.updateMany({
        where: { ownerTeamId: teamId, deletedAt: null },
        data: { ownerTeamId: null, ownerUserId: userId, deletedAt: now },
      });
      await tx.workspace.updateMany({ where: { ownerTeamId: teamId }, data: { ownerTeamId: null, ownerUserId: userId } });
      await tx.team.delete({ where: { id: teamId } });
    });
  }

  /**
   * Adds a company member to a company team. People from another company
   * (or none) are refused: no new guests. An admin adding themselves is
   * audited as ADMIN_JOINED_TEAM (that is how they open content).
   */
  async addTeamMember(userId: string, orgId: string, teamId: string, targetId: string, role: TeamRole) {
    await this.assertRole(userId, orgId, MANAGERS);
    const member = await prisma.$transaction(async (tx) => {
      // Second review should-fix 4: serialised with remove/leave, and the
      // target's membership is read after the lock, so a member removed in
      // parallel cannot be left in the team as a guest.
      await this.lockMembers(tx, orgId);
      await this.assertRole(userId, orgId, MANAGERS, tx);
      await this.companyTeam(tx, orgId, teamId);
      const target = await tx.organizationMember.findUnique({
        where: { userId: targetId },
        include: { user: { select: { name: true } } },
      });
      if (!target || target.organizationId !== orgId) {
        const name = (await tx.user.findUnique({ where: { id: targetId }, select: { name: true } }))?.name;
        throw new AppError('GUEST_NOT_ALLOWED', 409, undefined, name ? { name } : undefined);
      }
      const member = await tx.teamMember.upsert({
        where: { teamId_userId: { teamId, userId: targetId } },
        create: { teamId, userId: targetId, role },
        update: { role },
      });
      await this.log(
        tx,
        orgId,
        userId,
        targetId === userId ? AuditAction.ADMIN_JOINED_TEAM : AuditAction.MEMBER_JOINED,
        { targetUserId: targetId, role },
        teamId,
      );
      return member;
    });
    await this.notifyOrg(orgId);
    return member;
  }

  async removeTeamMember(userId: string, orgId: string, teamId: string, targetId: string) {
    await this.assertRole(userId, orgId, MANAGERS);
    await prisma.$transaction(async (tx) => {
      await this.companyTeam(tx, orgId, teamId);
      const member = await tx.teamMember.findUnique({ where: { teamId_userId: { teamId, userId: targetId } } });
      if (!member) throw new AppError('NOT_TEAM_MEMBER', 404);
      if (member.role === TeamRole.OWNER) {
        const owners = await tx.teamMember.count({ where: { teamId, role: TeamRole.OWNER } });
        if (owners <= 1) throw new AppError('CANNOT_REMOVE_LAST_OWNER', 409);
      }
      await tx.teamMember.delete({ where: { teamId_userId: { teamId, userId: targetId } } });
      await this.log(tx, orgId, userId, AuditAction.MEMBER_REMOVED, { targetUserId: targetId }, teamId);
    });
    await this.notifier.evictFromTeams(targetId, [teamId]);
    await this.notifyOrg(orgId);
  }

  // ─────────────────────────────────────────────────────────
  // Invites
  // ─────────────────────────────────────────────────────────

  /**
   * Owners and admins. A pending invite holds a seat; an invite at
   * used >= seats is refused (402). A user in another company can be invited
   * (the inviter does not learn it); accept enforces the one-company rule.
   */
  async invite(userId: string, orgId: string, input: CompanyInviteInput) {
    const m = await this.assertRole(userId, orgId, MANAGERS);
    await this.assertVerified(userId);
    const email = input.email.trim();
    this.assertInviteAllowed(m.organization, email);

    const invite = await prisma.$transaction(async (tx) => {
      // Serialise seat checks per company (count-then-insert).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_seats:${orgId}`}::text))`;
      if (input.teamId) await this.companyTeam(tx, orgId, input.teamId);
      const existing = await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
      if (existing) {
        const mem = await tx.organizationMember.findUnique({ where: { userId: existing.id } });
        if (mem?.organizationId === orgId) throw new AppError('ALREADY_IN_COMPANY', 409, 'This person is already in your company.');
      }
      const dup = await tx.teamInvite.findFirst({
        where: { ...this.pendingInviteWhere(orgId), email: { equals: email, mode: 'insensitive' } },
      });
      if (dup) throw new AppError('INVITE_EXISTS', 409);

      const acct = await this.entitlements.forOrg(tx, orgId);
      this.entitlements.assertAccountWritable(acct);
      this.entitlements.assert(acct, 'seats', await this.seatsUsedFor(tx, acct, orgId, input.teamId ?? null), 1);

      const created = await tx.teamInvite.create({
        data: {
          organizationId: orgId,
          orgRole: input.orgRole ?? OrgRole.MEMBER,
          teamId: input.teamId ?? null,
          role: input.teamRole ?? TeamRole.EDITOR,
          email,
          code: nanoid(32),
          createdBy: userId,
          expiresAt: new Date(Date.now() + INVITE_EXPIRY_DAYS * DAY_MS),
        },
      });
      await this.log(tx, orgId, userId, AuditAction.COMPANY_MEMBER_INVITED, {
        email,
        orgRole: created.orgRole,
        teamId: created.teamId,
      });
      return created;
    });
    const mail = await this.sendInviteMail(userId, m.organization, invite);
    return this.inviteOutput(invite, mail);
  }

  /**
   * Seat gate for a team-level invite from the desktop (team.service): the
   * company's seats, or the team's for TEAM_LEGACY_* plans; refused while
   * the company is restricted. `write` runs under the same per-company lock
   * and transaction, so two parallel invites can't both take the last seat.
   */
  async withSeat<T>(orgId: string, teamId: string, write: (tx: Tx) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_seats:${orgId}`}::text))`;
      const acct = await this.entitlements.forOrg(tx, orgId);
      this.entitlements.assertAccountWritable(acct);
      this.entitlements.assert(acct, 'seats', await this.seatsUsedFor(tx, acct, orgId, teamId), 1);
      return write(tx);
    });
  }

  private async companyInvite(tx: Tx, orgId: string, inviteId: string) {
    const invite = await tx.teamInvite.findFirst({
      where: { id: inviteId, OR: [{ organizationId: orgId }, { team: { organizationId: orgId } }] },
    });
    if (!invite) throw new AppError('INVITE_NOT_FOUND', 404);
    return invite;
  }

  /** Owners and admins. Hard-deletes a pending invite, freeing its seat. */
  async revokeInvite(userId: string, orgId: string, inviteId: string) {
    await this.assertRole(userId, orgId, MANAGERS);
    await prisma.$transaction(async (tx) => {
      const invite = await this.companyInvite(tx, orgId, inviteId);
      if (invite.acceptedAt) throw new AppError('INVITE_ALREADY_ACCEPTED', 409);
      await tx.teamInvite.delete({ where: { id: invite.id } });
      await this.log(tx, orgId, userId, AuditAction.COMPANY_MEMBER_REMOVED, { revokedInvite: invite.email });
    });
  }

  /** Same code, expiry now + 7 days, mail again. Reviving an expired invite must fit the seats. */
  async resendInvite(userId: string, orgId: string, inviteId: string) {
    const m = await this.assertRole(userId, orgId, MANAGERS);
    await this.assertVerified(userId);
    const invite = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`org_seats:${orgId}`}::text))`;
      const inv = await this.companyInvite(tx, orgId, inviteId);
      if (inv.acceptedAt) throw new AppError('INVITE_ALREADY_ACCEPTED', 409);
      if (inv.expiresAt <= new Date()) {
        const acct = await this.entitlements.forOrg(tx, orgId);
        this.entitlements.assertAccountWritable(acct);
        this.entitlements.assert(acct, 'seats', await this.seatsUsedFor(tx, acct, orgId, inv.teamId), 1);
      }
      if (this.resendPerInvite.isLimited(inv.id) || this.resendPerActor.isLimited(userId)) {
        throw new AppError('RATE_LIMITED', 429);
      }
      this.resendPerInvite.hit(inv.id);
      this.resendPerActor.hit(userId);
      return tx.teamInvite.update({
        where: { id: inv.id },
        data: { expiresAt: new Date(Date.now() + INVITE_EXPIRY_DAYS * DAY_MS) },
      });
    });
    const mail = await this.sendInviteMail(userId, m.organization, invite);
    return this.inviteOutput(invite, mail);
  }

  /** Read-only checks shared by preview and accept. */
  private async checkInvite(userId: string, code: string, userEmail: string) {
    const invite = await prisma.teamInvite.findUnique({ where: { code } });
    if (!invite) throw new AppError('INVITE_NOT_FOUND', 404);
    if (invite.acceptedAt) throw new AppError('INVITE_ALREADY_ACCEPTED', 409);
    if (invite.expiresAt < new Date()) throw new AppError('INVITE_EXPIRED', 410);
    if (!emailsMatch(invite.email, userEmail)) throw new AppError('INVITE_EMAIL_MISMATCH', 403);
    await this.assertVerified(userId);
    return invite;
  }

  /** The company an invite leads into (company invite, or a team invite of a company team). */
  private async inviteCompany(invite: TeamInvite, tx: Tx = prisma) {
    if (invite.organizationId) return tx.organization.findUnique({ where: { id: invite.organizationId } });
    if (!invite.teamId) return null;
    const team = await tx.team.findUnique({ where: { id: invite.teamId }, include: { organization: true } });
    return team?.organization ?? null;
  }

  /** GET /org-invites/:code — what the invite page shows, including the blocked state. */
  async previewInvite(userId: string, code: string, userEmail: string) {
    const invite = await this.checkInvite(userId, code, userEmail);
    const [org, team, inviter, mine] = await Promise.all([
      this.inviteCompany(invite),
      invite.teamId ? prisma.team.findUnique({ where: { id: invite.teamId }, select: { name: true } }) : null,
      prisma.user.findUnique({ where: { id: invite.createdBy }, select: { name: true } }),
      this.companyOf(userId),
    ]);
    const blocked = !!mine && (!org || mine.organizationId !== org.id);
    return {
      company: org && !org.deletedAt ? { id: org.id, name: org.name } : null,
      teamName: team?.name ?? null,
      inviterName: inviter?.name ?? '',
      orgRole: invite.orgRole ?? OrgRole.MEMBER,
      teamRole: invite.teamId ? invite.role : null,
      expiresAt: invite.expiresAt.toISOString(),
      alreadyInCompany: blocked ? { name: mine!.organization.name } : null,
    };
  }

  /**
   * Accept with the one-company rule (F8-01). A user in another company gets
   * 409 ALREADY_IN_COMPANY with their own company's name; the invite stays
   * usable. A user in no company joins as the invite's company role plus the
   * team. An invite already holds a seat, so accepting does not grow usage.
   */
  async acceptInvite(userId: string, code: string, userEmail: string) {
    const invite = await this.checkInvite(userId, code, userEmail);
    let result;
    try {
      result = await prisma.$transaction(async (tx) => {
        const found = await this.inviteCompany(invite, tx);
        // QA D7: same lock (and order) as account delete and member removal;
        // the company is re-read after it, since it may be gone by then.
        if (found) await this.lockMembers(tx, found.id);
        const org = found ? await tx.organization.findUnique({ where: { id: found.id } }) : null;
        if ((found && !org) || org?.deletedAt) throw new AppError('INVITE_NOT_FOUND', 404);
        const mine = await this.companyOf(userId, tx);
        if (org && mine && mine.organizationId !== org.id) {
          throw new AppError('ALREADY_IN_COMPANY', 409, undefined, { company: mine.organization.name });
        }
        this.assertInviteAllowed(org!, userEmail);
        const claimed = await tx.teamInvite.updateMany({
          where: { id: invite.id, acceptedAt: null },
          data: { acceptedAt: new Date() },
        });
        if (claimed.count !== 1) throw new AppError('INVITE_ALREADY_ACCEPTED', 409);

        let joinedCompany = false;
        if (org && !mine) {
          await tx.organizationMember.create({
            data: { organizationId: org.id, userId, role: invite.orgRole === OrgRole.ADMIN ? OrgRole.ADMIN : OrgRole.MEMBER },
          });
          joinedCompany = true;
          await this.log(tx, org.id, userId, AuditAction.COMPANY_MEMBER_JOINED, { orgRole: invite.orgRole ?? OrgRole.MEMBER });
        }
        let team: { id: string; name: string } | null = null;
        let alreadyMember = true;
        if (invite.teamId) {
          team = await tx.team.findUnique({ where: { id: invite.teamId }, select: { id: true, name: true } });
          if (team) {
            const existing = await tx.teamMember.findUnique({
              where: { teamId_userId: { teamId: team.id, userId } },
            });
            if (!existing) {
              alreadyMember = false;
              await tx.teamMember.create({
                data: { teamId: team.id, userId, role: invite.role === TeamRole.OWNER ? TeamRole.EDITOR : invite.role },
              });
              if (org) {
                await this.log(tx, org.id, userId, AuditAction.MEMBER_JOINED, { inviteId: invite.id }, team.id);
              } else {
                await tx.auditLogEntry.create({
                  data: { teamId: team.id, actorId: userId, action: AuditAction.MEMBER_JOINED, metadata: { inviteId: invite.id } },
                });
              }
            }
          }
        }
        return {
          teamId: team?.id ?? null,
          team,
          alreadyMember,
          company: org ? { id: org.id, name: org.name } : null,
          joinedCompany,
        };
      });
    } catch (e) {
      if (isUniqueViolation(e, 'user_id')) throw await this.alreadyInCompany(userId);
      throw e;
    }
    if (result.company && (result.joinedCompany || !result.alreadyMember)) await this.notifyOrg(result.company.id);
    else if (result.teamId && !result.alreadyMember) await this.notifier.notify({ teamId: result.teamId });
    return result;
  }

  // ─────────────────────────────────────────────────────────
  // Account (GET /me/account)
  // ─────────────────────────────────────────────────────────

  async account(user: { id: string; email: string; name: string }) {
    const [personal, m] = await Promise.all([
      prisma.subscription.findUnique({ where: { userId: user.id } }),
      this.companyOf(user.id),
    ]);
    let company = null;
    if (m) {
      const sub = await prisma.subscription.findUnique({ where: { organizationId: m.organizationId } });
      const s = summarize(sub);
      company = {
        id: m.organizationId,
        name: m.organization.name,
        role: m.role,
        plan: s.plan,
        state: s.state,
        graceUntil: s.graceUntil,
        trialEndsAt: s.trialEndsAt,
        readOnlyOverflow: s.readOnlyOverflow,
        everPaid: s.everPaid,
        hasCustomer: s.hasCustomer,
      };
    }
    return {
      user: { id: user.id, email: user.email, name: user.name },
      personal: summarize(personal),
      company,
    };
  }

  // ─────────────────────────────────────────────────────────
  // Helpers
  // ─────────────────────────────────────────────────────────

  /** Same gate as team invites: with real mail, inviting and accepting need a verified email. */
  private async assertVerified(userId: string): Promise<void> {
    if (!this.mail.configured) return;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } });
    if (!user?.emailVerifiedAt) throw new AppError('EMAIL_NOT_VERIFIED', 403);
  }

  /** Awaited but bounded by SMTP timeouts; never throws. */
  private async sendInviteMail(
    inviterId: string,
    org: Organization,
    invite: { email: string; code: string; role: TeamRole; teamId: string | null },
  ): Promise<InviteMailResult> {
    try {
      const [inviter, team] = await Promise.all([
        prisma.user.findUniqueOrThrow({ where: { id: inviterId }, select: { name: true, email: true } }),
        invite.teamId ? prisma.team.findUnique({ where: { id: invite.teamId }, select: { name: true } }) : null,
      ]);
      await this.mail.sendInvite({
        to: invite.email,
        teamName: team ? `${team.name} (${org.name})` : org.name,
        inviterName: inviter.name,
        inviterEmail: inviter.email,
        role: invite.role === TeamRole.VIEWER ? 'VIEWER' : 'EDITOR',
        code: invite.code,
      });
      return this.mail.configured ? 'sent' : 'disabled';
    } catch (e) {
      this.mail.logFailure('invite', e);
      return this.mail.configured ? 'failed' : 'disabled';
    }
  }

  private inviteOutput(invite: TeamInvite, mail: InviteMailResult) {
    return {
      id: invite.id,
      email: invite.email,
      orgRole: invite.orgRole,
      teamId: invite.teamId,
      teamRole: invite.teamId ? invite.role : null,
      expiresAt: invite.expiresAt,
      code: invite.code,
      mail,
      mailConfigured: this.mail.configured,
      link: this.mail.link('invite', invite.code),
    };
  }
}
