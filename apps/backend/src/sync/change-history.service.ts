import { Injectable, Optional } from '@nestjs/common';
import { prisma } from '@volt/db';
import {
  HISTORY_FIELD_PREVIEW_BYTES,
  HISTORY_PAGE_SIZE,
  type ChangeEntryDetail,
  type ChangeHistoryPage,
  type ChangeLogEntry,
  type ChangeOp,
  type HistoryActor,
  type HistoryTable,
  type SyncPushOutput,
} from '@volt/shared';

import { AppError } from '../common/app.error';
import { EntitlementService } from '../entitlements/entitlement.service';
import { CONTENT_FIELDS, POSITION_FIELDS, keepSecrets, pruneChangeLog, retentionCutoff } from './change-log';
import { SyncService } from './sync.service';

type Db = typeof prisma;
type Row = Record<string, unknown>;

/** Current row of a history table (full row; `select` keeps list reads small). */
function rowDelegate(db: Db, table: HistoryTable) {
  const d = {
    collection: db.collection,
    request: db.apiRequest,
    environment: db.environment,
    globals: db.workspaceGlobals,
    chain_board: db.chainBoard,
  }[table];
  return d as unknown as {
    findUnique(args: { where: { id: string }; select?: Record<string, boolean> }): Promise<Row | null>;
  };
}

const entrySelect = { revision: true, op: true, fields: true, omitted: true, actorId: true, at: true } as const;

/**
 * F4-02/F4-03: change history reads and restore. Callers authorize first
 * (VIEWER to read, EDITOR to restore). Retention comes from EntitlementService
 * at query time; each read also runs one bounded prune. No cache, no timer.
 */
@Injectable()
export class ChangeHistoryService {
  private readonly entitlements: EntitlementService;

  constructor(
    private readonly sync: SyncService,
    @Optional() entitlements?: EntitlementService,
  ) {
    this.entitlements = entitlements ?? new EntitlementService();
  }

  /** Retention of the workspace's account, with a bounded prune of what fell out. */
  private async window(workspaceId: string) {
    const { account } = await this.entitlements.forWorkspace(prisma, workspaceId);
    const days = this.entitlements.changeHistoryDays(account);
    const cutoff = retentionCutoff(days);
    await pruneChangeLog(prisma, workspaceId, cutoff);
    return { account, days, cutoff };
  }

  private async currentRow(workspaceId: string, table: HistoryTable, rowId: string, select?: Record<string, boolean>) {
    const row = await rowDelegate(prisma, table).findUnique({
      where: { id: rowId },
      ...(select ? { select: { ...select, workspaceId: true } } : {}),
    });
    return row && row.workspaceId === workspaceId ? row : null;
  }

  private toEntry(
    e: { revision: bigint; op: string; fields: string[]; omitted: string[]; actorId: string | null; at: Date },
    actors: Map<string, HistoryActor>,
  ): ChangeLogEntry {
    return {
      revision: e.revision.toString(),
      op: e.op as ChangeOp,
      fields: e.fields,
      omitted: e.omitted,
      actor: e.actorId ? actors.get(e.actorId) ?? null : null,
      at: e.at.toISOString(),
    };
  }

  /** One page (50, newest first, cursor = revision). No field values. */
  async list(
    workspaceId: string,
    table: HistoryTable,
    rowId: string,
    cursor?: string,
  ): Promise<ChangeHistoryPage> {
    const { account, days, cutoff } = await this.window(workspaceId);
    const [row, rows] = await Promise.all([
      this.currentRow(workspaceId, table, rowId, { updatedBy: true, updatedAt: true }),
      prisma.changeLog.findMany({
        where: {
          workspaceId,
          rowId,
          table,
          at: { gte: cutoff },
          ...(cursor ? { revision: { lt: BigInt(cursor) } } : {}),
        },
        orderBy: { revision: 'desc' },
        take: HISTORY_PAGE_SIZE + 1,
        select: entrySelect,
      }),
    ]);
    const page = rows.slice(0, HISTORY_PAGE_SIZE);
    const lastBy = (row?.updatedBy as string | null | undefined) ?? null;
    const actors = await this.sync.actors([lastBy, ...page.map((e) => e.actorId)]);
    return {
      lastEditedBy: lastBy ? actors.get(lastBy)! : null,
      lastEditedAt: row?.updatedAt instanceof Date ? row.updatedAt.toISOString() : null,
      retentionDays: days,
      plan: account.eff.plan,
      accountKind: account.kind,
      entries: page.map((e) => this.toEntry(e, actors)),
      nextCursor: rows.length > HISTORY_PAGE_SIZE ? page[page.length - 1]!.revision.toString() : null,
    };
  }

  /**
   * Values of `fields` right after revision `asOf`: for each field, the
   * `before` of the first later entry that changed it, else the current row.
   * One indexed query. `unavailable`: the needed value is not stored.
   */
  private async valuesAt(
    workspaceId: string,
    table: HistoryTable,
    rowId: string,
    asOf: bigint,
    fields: readonly string[],
    current: Row,
  ): Promise<{ values: Row; unavailable: string[] }> {
    const later = fields.length
      ? await prisma.$queryRaw<Array<{ field: string; has: boolean; value: unknown }>>`
          SELECT DISTINCT ON (f) f AS field, coalesce(jsonb_exists(before, f), false) AS has, before -> f AS value
          FROM change_log, unnest(fields) AS f
          WHERE workspace_id = ${workspaceId}::uuid AND row_id = ${rowId}::uuid AND "table" = ${table}
            AND revision > ${asOf} AND f = ANY(${[...fields]}::text[])
          ORDER BY f, revision ASC`
      : [];
    const byField = new Map(later.map((l) => [l.field, l]));
    const values: Row = {};
    const unavailable: string[] = [];
    for (const f of fields) {
      const l = byField.get(f);
      if (!l) values[f] = current[f] ?? null;
      else if (l.has) values[f] = l.value ?? null;
      else unavailable.push(f);
    }
    return { values, unavailable };
  }

  /** Before/after values of one entry (its fields; all content for create/delete). */
  async entry(
    workspaceId: string,
    table: HistoryTable,
    rowId: string,
    revision: string,
    full = false,
  ): Promise<ChangeEntryDetail> {
    const { cutoff } = await this.window(workspaceId);
    const e = await prisma.changeLog.findFirst({
      where: { workspaceId, rowId, table, revision: BigInt(revision), at: { gte: cutoff } },
    });
    const current = e ? await this.currentRow(workspaceId, table, rowId) : null;
    if (!e || !current) throw new AppError('HISTORY_NOT_FOUND', 404);

    const content = CONTENT_FIELDS[table];
    const op = e.op as ChangeOp;
    const stored = (e.before ?? null) as Row | null;
    let before: Row | null = null;
    let after: Row | null = null;
    const unavailable = new Set<string>(e.omitted);

    if (op === 'delete') {
      // A delete leaves the content as it was: "before" = the state at that revision.
      const at = await this.valuesAt(workspaceId, table, rowId, e.revision, content, current);
      before = at.values;
      at.unavailable.forEach((f) => unavailable.add(f));
    } else {
      const fields = op === 'create' && stored === null ? content : e.fields;
      const at = await this.valuesAt(workspaceId, table, rowId, e.revision, fields, current);
      after = at.values;
      at.unavailable.forEach((f) => unavailable.add(f));
      if (stored !== null) {
        before = {};
        for (const f of e.fields) if (f in stored) before[f] = stored[f];
      }
    }

    const truncated: string[] = [];
    if (!full) {
      for (const [side, obj] of [['before', before], ['after', after]] as const) {
        if (!obj) continue;
        for (const [k, v] of Object.entries(obj)) {
          const text = JSON.stringify(v ?? null);
          if (Buffer.byteLength(text, 'utf8') <= HISTORY_FIELD_PREVIEW_BYTES) continue;
          obj[k] = Buffer.from(text, 'utf8').subarray(0, HISTORY_FIELD_PREVIEW_BYTES).toString('utf8');
          truncated.push(`${side}.${k}`);
        }
      }
    }
    const actors = await this.sync.actors([e.actorId]);
    return { entry: this.toEntry(e, actors), before, after, truncated, unavailable: [...unavailable] };
  }

  /**
   * F4-03: restore the row's content as of `asOf` (folder and position stay
   * as they are; a deleted row comes back). Writes an `op=restore` entry.
   */
  async restore(
    userId: string,
    workspaceId: string,
    table: HistoryTable,
    rowId: string,
    asOf: string,
    expectedRevision?: string,
  ): Promise<SyncPushOutput> {
    // F4 review M1: the base revision is captured before the row is read and
    // rebuilt, so a push that lands in between makes the restore's own push
    // answer 409 REVISION_CONFLICT instead of overwriting that edit with stale
    // values (and makes the expectedRevision check atomic with the write).
    const { currentRevision: baseRevision } = await prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { currentRevision: true },
    });
    const { cutoff } = await this.window(workspaceId);
    const current = await this.currentRow(workspaceId, table, rowId);
    if (!current) throw new AppError('HISTORY_NOT_FOUND', 404);
    if (expectedRevision !== undefined && (current.revision as bigint).toString() !== expectedRevision) {
      throw new AppError('HISTORY_STALE', 409, undefined, { revision: (current.revision as bigint).toString() });
    }

    // The window must reach back to asOf: the oldest kept entry may be undone
    // (asOf = its revision - 1), nothing older; a fresh create cannot be undone.
    const at = BigInt(asOf);
    const oldest = await prisma.changeLog.findFirst({
      where: { workspaceId, rowId, table, at: { gte: cutoff } },
      orderBy: { revision: 'asc' },
      select: { revision: true, op: true, before: true },
    });
    const freshCreate = oldest?.op === 'create' && oldest.before === null;
    if (!oldest || at < oldest.revision - 1n || (freshCreate && at < oldest.revision)) {
      throw new AppError('HISTORY_UNAVAILABLE', 422);
    }

    const position = new Set(POSITION_FIELDS[table]);
    const fields = CONTENT_FIELDS[table].filter((f) => !position.has(f));
    const { values, unavailable } = await this.valuesAt(workspaceId, table, rowId, at, fields, current);
    if (unavailable.length) {
      throw new AppError('HISTORY_UNAVAILABLE', 422, undefined, { fields: unavailable });
    }
    const data: Row = { ...values };
    // Never un-secret a variable: a key secret now stays secret (value local).
    if ('variables' in data) data.variables = keepSecrets(data.variables, current.variables);
    for (const f of position) data[f] = current[f] ?? null;
    return this.sync.restoreRow(userId, workspaceId, table, rowId, data, baseRevision.toString());
  }
}
