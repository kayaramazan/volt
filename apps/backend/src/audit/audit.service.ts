import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@volt/db';
import { prisma, AuditAction } from '@volt/db';

const MAX_PAGE = 500;
const DEFAULT_PAGE = 100;
/** F8-08: company log page size (cursor pagination, never unbounded). */
export const ORG_AUDIT_PAGE = 50;
const DAY_MS = 86_400_000;

type Tx = Prisma.TransactionClient;

export interface OrgAuditEntry {
  organizationId: string;
  teamId?: string | null;
  actorId: string | null;
  action: AuditAction;
  metadata?: Prisma.InputJsonValue;
}

/** Opaque cursor: `<createdAt ms>_<id>` in base64url. */
export function encodeAuditCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.getTime()}_${id}`, 'utf8').toString('base64url');
}

export function decodeAuditCursor(cursor: string | undefined | null): { createdAt: Date; id: string } | null {
  if (!cursor) return null;
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const sep = raw.indexOf('_');
  const ms = Number(raw.slice(0, sep));
  const id = raw.slice(sep + 1);
  if (sep < 1 || !Number.isFinite(ms) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { createdAt: new Date(ms), id };
}

export interface AuditEntryView {
  id: string;
  teamId: string | null;
  action: AuditAction;
  metadata: Prisma.JsonValue;
  createdAt: Date;
  actor: { id: string; name: string; email: string } | null;
}

@Injectable()
export class AuditService {
  private readonly log = new Logger('AuditService');

  /**
   * Append-only record of a team-scoped action.
   *
   * Audit writes are best-effort: they must never block the underlying
   * mutation. Callers fire-and-forget unless they explicitly await it.
   * A failure here is logged but swallowed so the user-visible operation
   * still succeeds.
   */
  async record(
    teamId: string,
    actorId: string | null,
    action: AuditAction,
    metadata: Prisma.InputJsonValue = {},
  ): Promise<void> {
    try {
      await prisma.auditLogEntry.create({
        data: { teamId, actorId, action, metadata },
      });
    } catch (e) {
      this.log.warn(`failed to write audit entry: ${(e as Error).message}`);
    }
  }

  /**
   * F8-08: company-level entry, written inside the caller's transaction, so
   * a failed audit write rolls the action back. Entries older than
   * `retentionDays` for this company are pruned on insert (indexed on
   * organization_id, created_at; no timer).
   */
  async recordOrg(tx: Tx, entry: OrgAuditEntry, retentionDays = 365): Promise<void> {
    await tx.auditLogEntry.create({
      data: {
        organizationId: entry.organizationId,
        teamId: entry.teamId ?? null,
        actorId: entry.actorId,
        action: entry.action,
        metadata: entry.metadata ?? {},
      },
    });
    await tx.auditLogEntry.deleteMany({
      where: {
        organizationId: entry.organizationId,
        createdAt: { lt: new Date(Date.now() - retentionDays * DAY_MS) },
      },
    });
  }

  /**
   * F8-08: the company log, newest first, 50 per page. The union of rows
   * tagged with the company and rows of its teams that predate the tag.
   */
  async listOrg(
    organizationId: string,
    cursor?: string | null,
  ): Promise<{ entries: AuditEntryView[]; nextCursor: string | null }> {
    const teams = await prisma.team.findMany({ where: { organizationId }, select: { id: true } });
    const after = decodeAuditCursor(cursor);
    const rows = await prisma.auditLogEntry.findMany({
      where: {
        AND: [
          { OR: [{ organizationId }, { teamId: { in: teams.map((t) => t.id) }, organizationId: null }] },
          after
            ? {
                OR: [
                  { createdAt: { lt: after.createdAt } },
                  { createdAt: after.createdAt, id: { lt: after.id } },
                ],
              }
            : {},
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ORG_AUDIT_PAGE + 1,
    });
    const page = rows.slice(0, ORG_AUDIT_PAGE);
    const last = page[page.length - 1];
    return {
      entries: await this.hydrate(page),
      nextCursor: rows.length > ORG_AUDIT_PAGE && last ? encodeAuditCursor(last.createdAt, last.id) : null,
    };
  }

  async list(teamId: string, limit = DEFAULT_PAGE): Promise<AuditEntryView[]> {
    const take = Math.min(Math.max(1, limit | 0), MAX_PAGE);
    const rows = await prisma.auditLogEntry.findMany({
      where: { teamId },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return this.hydrate(rows);
  }

  private async hydrate(
    rows: { id: string; teamId: string | null; actorId: string | null; action: AuditAction; metadata: Prisma.JsonValue; createdAt: Date }[],
  ): Promise<AuditEntryView[]> {
    // Hydrate the actor name/email for display. Actors may be null (system
    // events) so we batch-lookup once at the end.
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => !!x))];
    const users = actorIds.length
      ? await prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
    const userById = new Map(users.map((u) => [u.id, u]));

    return rows.map((r) => ({
      id: r.id,
      teamId: r.teamId,
      action: r.action,
      metadata: r.metadata as Prisma.JsonValue,
      createdAt: r.createdAt,
      actor: r.actorId ? userById.get(r.actorId) ?? null : null,
    }));
  }
}
