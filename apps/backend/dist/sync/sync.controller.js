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
exports.SyncController = void 0;
const common_1 = require("@nestjs/common");
const rxjs_1 = require("rxjs");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const sync_service_1 = require("./sync.service");
const change_history_service_1 = require("./change-history.service");
const fork_service_1 = require("./fork.service");
const sync_stream_service_1 = require("./sync-stream.service");
const session_guard_1 = require("../auth/session.guard");
const workspace_service_1 = require("../workspace/workspace.service");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
const zod_pipe_1 = require("../common/pipes/zod.pipe");
const app_error_1 = require("../common/app.error");
const rate_limit_1 = require("../common/rate-limit");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const collab_gate_1 = require("../collab/collab-gate");
const audit_service_1 = require("../audit/audit.service");
let SyncController = class SyncController {
    sync;
    streams;
    workspaces;
    constructor(sync, streams, workspaces, history, entitlements, audit, forks) {
        this.sync = sync;
        this.streams = streams;
        this.workspaces = workspaces;
        this.audit = audit ?? new audit_service_1.AuditService();
        this.history = history ?? new change_history_service_1.ChangeHistoryService(sync);
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
        this.gate = new collab_gate_1.CollabGate(workspaces, this.entitlements);
        this.forks = forks ?? new fork_service_1.ForkService(sync, workspaces, this.entitlements, this.audit);
    }
    forks;
    history;
    entitlements;
    gate;
    audit;
    /** F5-03: 60 presence updates per minute per connection (bounded, no timer). */
    presenceLimiter = new rate_limit_1.FixedWindowLimiter({ max: 60, windowMs: 60_000, maxKeys: 5_000 });
    async push(user, input) {
        await this.workspaces.assertRole(user.id, input.workspaceId, 'EDITOR');
        return this.sync.push(user.id, input.workspaceId, input.baseRevision, input.changes, {
            refusals: input.refusals,
        });
    }
    /**
     * F6-02: set or clear who can edit a folder (OWNER of a team workspace on a
     * plan with folder permissions; clearing stays allowed after a downgrade).
     */
    async folderAccess(user, input) {
        const { workspace } = await this.workspaces.assertRole(user.id, input.workspaceId, 'OWNER');
        if (!workspace.ownerTeamId)
            throw new app_error_1.AppError('WORKSPACE_NOT_FOUND', 404);
        if (input.editors !== null) {
            const { account } = await this.entitlements.forWorkspace(db_1.prisma, input.workspaceId);
            if (!this.entitlements.hasFeature(account, 'folderPermissions')) {
                throw this.entitlements.limitError(account, 'folderPermissions', 0, 0);
            }
        }
        const out = await this.sync.setFolderAccess(user.id, input.workspaceId, workspace.ownerTeamId, input.collectionId, input.editors);
        await this.audit.record(workspace.ownerTeamId, user.id, 'FOLDER_ACCESS_CHANGED', {
            workspaceId: input.workspaceId,
            collectionId: input.collectionId,
            editors: out.editors === null ? null : out.editors.length,
        });
        return out;
    }
    /** F6-03: copy a collection subtree into another team workspace of the same company. */
    forkCreate(user, input) {
        return this.forks.create(user.id, input);
    }
    forkList(user, workspaceId) {
        return this.forks.list(user.id, workspaceId);
    }
    forkStatus(user, id) {
        return this.forks.status(user.id, id);
    }
    forkPreview(user, id, input) {
        return this.forks.preview(user.id, id, input.direction, input.scopeCollectionId);
    }
    forkDiff(user, id, q) {
        return this.forks.diff(user.id, id, q.rowId, q.scopeCollectionId);
    }
    forkMerge(user, id, input) {
        return this.forks.merge(user.id, id, input);
    }
    async pull(user, workspaceId, since, tables) {
        await this.workspaces.assertRole(user.id, workspaceId, 'VIEWER');
        const parsed = shared_1.SyncPullInput.parse({ workspaceId, since: since ?? '0', tables });
        return this.sync.pull(parsed.workspaceId, parsed.since, parsed.tables);
    }
    /**
     * SSE stream. The client subscribes to receive `change` and `heartbeat` events
     * for the given workspace.
     *
     * Auth note: SSE in browsers can't send custom headers, so the client passes
     * the session token as ?token= in the URL. SessionGuard accepts this.
     */
    async stream(user, workspaceId) {
        const { workspace } = await this.workspaces.assertRole(user.id, workspaceId, 'VIEWER');
        // F5: presence only for team workspaces whose plan has collaboration.
        let collab = false;
        if (workspace.ownerTeamId) {
            const { account } = await this.entitlements.forWorkspace(db_1.prisma, workspaceId);
            collab = this.entitlements.hasFeature(account, 'collaboration');
        }
        return this.streams.subscribe(workspaceId, user.id, { collab }).pipe((0, rxjs_1.map)((event) => ({
            type: event.type,
            data: event,
        })));
    }
    /**
     * F5-03: announce the row this connection has open (or null). Viewers and
     * up, Business team workspaces only. The connection must exist on this
     * instance and belong to the caller.
     */
    async presence(user, input) {
        const access = await this.gate.read(user.id, input.workspaceId);
        if (!access.collab)
            throw this.entitlements.limitError(access.account, 'collaboration', 0, 0);
        if (!this.streams.hasConnection(input.workspaceId, input.connectionId, user.id)) {
            throw new app_error_1.AppError('PRESENCE_UNKNOWN', 404);
        }
        if (!this.presenceLimiter.hit(input.connectionId).allowed)
            throw new app_error_1.AppError('RATE_LIMITED', 429);
        // A row id that is not a live request or collection of this workspace
        // (e.g. a local row not pushed yet) is announced as "no shared row".
        let rowId = input.rowId;
        if (rowId) {
            const where = { id: rowId, workspaceId: input.workspaceId, deletedAt: null };
            const [r, c] = await Promise.all([
                db_1.prisma.apiRequest.findFirst({ where, select: { id: true } }),
                db_1.prisma.collection.findFirst({ where, select: { id: true } }),
            ]);
            if (!r && !c)
                rowId = null;
        }
        this.streams.setPresence(input.workspaceId, input.connectionId, user.id, rowId);
        return { ok: true };
    }
    /** F4-02: one page of a row's change history (anyone who can read the workspace). */
    async historyList(user, workspaceId, table, rowId, cursor) {
        const q = shared_1.ChangeHistoryInput.parse({ workspaceId, table, rowId, cursor });
        await this.workspaces.assertRole(user.id, q.workspaceId, 'VIEWER');
        return this.history.list(q.workspaceId, q.table, q.rowId, q.cursor);
    }
    /** F4-02: before/after values of one entry. */
    async historyEntry(user, workspaceId, table, rowId, revision, full) {
        const q = shared_1.ChangeEntryInput.parse({ workspaceId, table, rowId, revision, full });
        await this.workspaces.assertRole(user.id, q.workspaceId, 'VIEWER');
        return this.history.entry(q.workspaceId, q.table, q.rowId, q.revision, q.full);
    }
    /** F4-03: restore a row's content as of a revision (editors and up). */
    async historyRestore(user, input) {
        await this.workspaces.assertRole(user.id, input.workspaceId, 'EDITOR');
        return this.history.restore(user.id, input.workspaceId, input.table, input.rowId, input.asOf, input.expectedRevision);
    }
    async conflicts(user, workspaceId) {
        await this.workspaces.assertRole(user.id, workspaceId, 'VIEWER');
        return this.sync.listConflicts(workspaceId);
    }
    async restoreConflict(user, id) {
        // Load first, then authorize against the conflict's own workspace. An
        // unknown id and a workspace the caller can't see both answer 404.
        const conflict = await this.sync.findConflict(id);
        await this.workspaces.assertRole(user.id, conflict.workspaceId, 'EDITOR');
        return this.sync.restoreConflict(user.id, conflict);
    }
};
exports.SyncController = SyncController;
__decorate([
    (0, common_1.Post)('push'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.SyncPushInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "push", null);
__decorate([
    (0, common_1.Put)('folder-access'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.FolderAccessInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "folderAccess", null);
__decorate([
    (0, common_1.Post)('forks'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.ForkCreateInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "forkCreate", null);
__decorate([
    (0, common_1.Get)('forks'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('workspaceId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "forkList", null);
__decorate([
    (0, common_1.Get)('forks/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "forkStatus", null);
__decorate([
    (0, common_1.Post)('forks/:id/preview'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.ForkPreviewInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "forkPreview", null);
__decorate([
    (0, common_1.Get)('forks/:id/diff'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)(new zod_pipe_1.ZodValidationPipe(shared_1.ForkDiffQuery))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "forkDiff", null);
__decorate([
    (0, common_1.Post)('forks/:id/merge'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.ForkMergeInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], SyncController.prototype, "forkMerge", null);
__decorate([
    (0, common_1.Get)('pull'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('workspaceId', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)('since')),
    __param(3, (0, common_1.Query)('tables')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "pull", null);
__decorate([
    (0, common_1.Sse)('stream'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('workspaceId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "stream", null);
__decorate([
    (0, common_1.Post)('presence'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.PresenceInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "presence", null);
__decorate([
    (0, common_1.Get)('history'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('workspaceId')),
    __param(2, (0, common_1.Query)('table')),
    __param(3, (0, common_1.Query)('rowId')),
    __param(4, (0, common_1.Query)('cursor')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "historyList", null);
__decorate([
    (0, common_1.Get)('history/entry'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('workspaceId')),
    __param(2, (0, common_1.Query)('table')),
    __param(3, (0, common_1.Query)('rowId')),
    __param(4, (0, common_1.Query)('revision')),
    __param(5, (0, common_1.Query)('full')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "historyEntry", null);
__decorate([
    (0, common_1.Post)('history/restore'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.RestoreRowInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "historyRestore", null);
__decorate([
    (0, common_1.Get)('conflicts'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('workspaceId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "conflicts", null);
__decorate([
    (0, common_1.Post)('conflicts/:id/restore'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], SyncController.prototype, "restoreConflict", null);
exports.SyncController = SyncController = __decorate([
    (0, common_1.Controller)('sync'),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __param(3, (0, common_1.Optional)()),
    __param(4, (0, common_1.Optional)()),
    __param(5, (0, common_1.Optional)()),
    __param(6, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [sync_service_1.SyncService,
        sync_stream_service_1.SyncStreamService,
        workspace_service_1.WorkspaceService,
        change_history_service_1.ChangeHistoryService,
        entitlement_service_1.EntitlementService,
        audit_service_1.AuditService,
        fork_service_1.ForkService])
], SyncController);
//# sourceMappingURL=sync.controller.js.map