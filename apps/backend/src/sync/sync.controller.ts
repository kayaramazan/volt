import {
  Body,
  Controller,
  Get,
  HttpCode,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import type { MessageEvent } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { prisma } from '@volt/db';
import {
  ChangeEntryInput,
  ChangeHistoryInput,
  FolderAccessInput,
  ForkCreateInput,
  ForkDiffQuery,
  ForkMergeInput,
  ForkPreviewInput,
  PresenceInput,
  RestoreRowInput,
  SyncPullInput,
  SyncPushInput,
} from '@volt/shared';

import { SyncService } from './sync.service';
import { ChangeHistoryService } from './change-history.service';
import { ForkService } from './fork.service';
import { SyncStreamService } from './sync-stream.service';
import { SessionGuard } from '../auth/session.guard';
import { WorkspaceService } from '../workspace/workspace.service';
import { CurrentUser, type RequestUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod.pipe';
import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { EntitlementService } from '../entitlements/entitlement.service';
import { CollabGate } from '../collab/collab-gate';
import { AuditService } from '../audit/audit.service';

@Controller('sync')
@UseGuards(SessionGuard)
export class SyncController {
  constructor(
    private readonly sync: SyncService,
    private readonly streams: SyncStreamService,
    private readonly workspaces: WorkspaceService,
    @Optional() history?: ChangeHistoryService,
    @Optional() entitlements?: EntitlementService,
    @Optional() audit?: AuditService,
    @Optional() forks?: ForkService,
  ) {
    this.audit = audit ?? new AuditService();
    this.history = history ?? new ChangeHistoryService(sync);
    this.entitlements = entitlements ?? new EntitlementService();
    this.gate = new CollabGate(workspaces, this.entitlements);
    this.forks = forks ?? new ForkService(sync, workspaces, this.entitlements, this.audit);
  }

  private readonly forks: ForkService;

  private readonly history: ChangeHistoryService;
  private readonly entitlements: EntitlementService;
  private readonly gate: CollabGate;
  private readonly audit: AuditService;
  /** F5-03: 60 presence updates per minute per connection (bounded, no timer). */
  readonly presenceLimiter = new FixedWindowLimiter({ max: 60, windowMs: 60_000, maxKeys: 5_000 });

  @Post('push')
  @HttpCode(200)
  async push(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(SyncPushInput)) input: import('@volt/shared').SyncPushInput,
  ) {
    await this.workspaces.assertRole(user.id, input.workspaceId, 'EDITOR');
    return this.sync.push(user.id, input.workspaceId, input.baseRevision, input.changes, {
      refusals: input.refusals,
    });
  }

  /**
   * F6-02: set or clear who can edit a folder (OWNER of a team workspace on a
   * plan with folder permissions; clearing stays allowed after a downgrade).
   */
  @Put('folder-access')
  async folderAccess(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(FolderAccessInput)) input: FolderAccessInput,
  ) {
    const { workspace } = await this.workspaces.assertRole(user.id, input.workspaceId, 'OWNER');
    if (!workspace.ownerTeamId) throw new AppError('WORKSPACE_NOT_FOUND', 404);
    if (input.editors !== null) {
      const { account } = await this.entitlements.forWorkspace(prisma, input.workspaceId);
      if (!this.entitlements.hasFeature(account, 'folderPermissions')) {
        throw this.entitlements.limitError(account, 'folderPermissions', 0, 0);
      }
    }
    const out = await this.sync.setFolderAccess(
      user.id,
      input.workspaceId,
      workspace.ownerTeamId,
      input.collectionId,
      input.editors,
    );
    await this.audit.record(workspace.ownerTeamId, user.id, 'FOLDER_ACCESS_CHANGED', {
      workspaceId: input.workspaceId,
      collectionId: input.collectionId,
      editors: out.editors === null ? null : out.editors.length,
    });
    return out;
  }

  /** F6-03: copy a collection subtree into another team workspace of the same company. */
  @Post('forks')
  @HttpCode(200)
  forkCreate(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(ForkCreateInput)) input: ForkCreateInput,
  ) {
    return this.forks.create(user.id, input);
  }

  @Get('forks')
  forkList(@CurrentUser() user: RequestUser, @Query('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.forks.list(user.id, workspaceId);
  }

  @Get('forks/:id')
  forkStatus(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.forks.status(user.id, id);
  }

  @Post('forks/:id/preview')
  @HttpCode(200)
  forkPreview(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ForkPreviewInput)) input: ForkPreviewInput,
  ) {
    return this.forks.preview(user.id, id, input.direction, input.scopeCollectionId);
  }

  @Get('forks/:id/diff')
  forkDiff(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(ForkDiffQuery)) q: ForkDiffQuery,
  ) {
    return this.forks.diff(user.id, id, q.rowId, q.scopeCollectionId);
  }

  @Post('forks/:id/merge')
  @HttpCode(200)
  forkMerge(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ForkMergeInput)) input: ForkMergeInput,
  ) {
    return this.forks.merge(user.id, id, input);
  }

  @Get('pull')
  async pull(
    @CurrentUser() user: RequestUser,
    @Query('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Query('since') since: string,
    @Query('tables') tables?: string,
  ) {
    await this.workspaces.assertRole(user.id, workspaceId, 'VIEWER');
    const parsed = SyncPullInput.parse({ workspaceId, since: since ?? '0', tables });
    return this.sync.pull(parsed.workspaceId, parsed.since, parsed.tables);
  }

  /**
   * SSE stream. The client subscribes to receive `change` and `heartbeat` events
   * for the given workspace.
   *
   * Auth note: SSE in browsers can't send custom headers, so the client passes
   * the session token as ?token= in the URL. SessionGuard accepts this.
   */
  @Sse('stream')
  async stream(
    @CurrentUser() user: RequestUser,
    @Query('workspaceId', ParseUUIDPipe) workspaceId: string,
  ): Promise<Observable<MessageEvent>> {
    const { workspace } = await this.workspaces.assertRole(user.id, workspaceId, 'VIEWER');
    // F5: presence only for team workspaces whose plan has collaboration.
    let collab = false;
    if (workspace.ownerTeamId) {
      const { account } = await this.entitlements.forWorkspace(prisma, workspaceId);
      collab = this.entitlements.hasFeature(account, 'collaboration');
    }

    return this.streams.subscribe(workspaceId, user.id, { collab }).pipe(
      map((event) => ({
        type: event.type,
        data: event,
      })),
    );
  }

  /**
   * F5-03: announce the row this connection has open (or null). Viewers and
   * up, Business team workspaces only. The connection must exist on this
   * instance and belong to the caller.
   */
  @Post('presence')
  @HttpCode(200)
  async presence(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(PresenceInput)) input: PresenceInput,
  ): Promise<{ ok: true }> {
    const access = await this.gate.read(user.id, input.workspaceId);
    if (!access.collab) throw this.entitlements.limitError(access.account, 'collaboration', 0, 0);
    if (!this.streams.hasConnection(input.workspaceId, input.connectionId, user.id)) {
      throw new AppError('PRESENCE_UNKNOWN', 404);
    }
    if (!this.presenceLimiter.hit(input.connectionId).allowed) throw new AppError('RATE_LIMITED', 429);
    // A row id that is not a live request or collection of this workspace
    // (e.g. a local row not pushed yet) is announced as "no shared row".
    let rowId = input.rowId;
    if (rowId) {
      const where = { id: rowId, workspaceId: input.workspaceId, deletedAt: null };
      const [r, c] = await Promise.all([
        prisma.apiRequest.findFirst({ where, select: { id: true } }),
        prisma.collection.findFirst({ where, select: { id: true } }),
      ]);
      if (!r && !c) rowId = null;
    }
    this.streams.setPresence(input.workspaceId, input.connectionId, user.id, rowId);
    return { ok: true };
  }

  /** F4-02: one page of a row's change history (anyone who can read the workspace). */
  @Get('history')
  async historyList(
    @CurrentUser() user: RequestUser,
    @Query('workspaceId') workspaceId: string,
    @Query('table') table: string,
    @Query('rowId') rowId: string,
    @Query('cursor') cursor?: string,
  ) {
    const q = ChangeHistoryInput.parse({ workspaceId, table, rowId, cursor });
    await this.workspaces.assertRole(user.id, q.workspaceId, 'VIEWER');
    return this.history.list(q.workspaceId, q.table, q.rowId, q.cursor);
  }

  /** F4-02: before/after values of one entry. */
  @Get('history/entry')
  async historyEntry(
    @CurrentUser() user: RequestUser,
    @Query('workspaceId') workspaceId: string,
    @Query('table') table: string,
    @Query('rowId') rowId: string,
    @Query('revision') revision: string,
    @Query('full') full?: string,
  ) {
    const q = ChangeEntryInput.parse({ workspaceId, table, rowId, revision, full });
    await this.workspaces.assertRole(user.id, q.workspaceId, 'VIEWER');
    return this.history.entry(q.workspaceId, q.table, q.rowId, q.revision, q.full);
  }

  /** F4-03: restore a row's content as of a revision (editors and up). */
  @Post('history/restore')
  @HttpCode(200)
  async historyRestore(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(RestoreRowInput)) input: import('@volt/shared').RestoreRowInput,
  ) {
    await this.workspaces.assertRole(user.id, input.workspaceId, 'EDITOR');
    return this.history.restore(user.id, input.workspaceId, input.table, input.rowId, input.asOf, input.expectedRevision);
  }

  @Get('conflicts')
  async conflicts(
    @CurrentUser() user: RequestUser,
    @Query('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    await this.workspaces.assertRole(user.id, workspaceId, 'VIEWER');
    return this.sync.listConflicts(workspaceId);
  }

  @Post('conflicts/:id/restore')
  async restoreConflict(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    // Load first, then authorize against the conflict's own workspace. An
    // unknown id and a workspace the caller can't see both answer 404.
    const conflict = await this.sync.findConflict(id);
    await this.workspaces.assertRole(user.id, conflict.workspaceId, 'EDITOR');
    return this.sync.restoreConflict(user.id, conflict);
  }
}
