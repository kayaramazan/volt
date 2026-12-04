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
exports.DocsService = exports.newSlug = exports.SLUG_RE = void 0;
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../common/app.error");
const rate_limit_1 = require("../common/rate-limit");
const audit_service_1 = require("../audit/audit.service");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const workspace_service_1 = require("../workspace/workspace.service");
const docs_offline_1 = require("./docs-offline");
const docs_render_1 = require("./docs-render");
/** Slug: 128 random bits, 22 chars base64url. */
exports.SLUG_RE = /^[A-Za-z0-9_-]{22}$/;
const newSlug = () => (0, node_crypto_1.randomBytes)(16).toString('base64url');
exports.newSlug = newSlug;
/**
 * F6-04: publish a collection as a public documentation page (snapshot).
 * OWNER only (personal workspace: its owner). The page is rendered once here
 * and stored; serving is in DocsPublicController.
 */
let DocsService = class DocsService {
    workspaces;
    entitlements;
    audit;
    /** 10 preview or publish calls per minute per user (bounded, no timer). */
    limiter = new rate_limit_1.FixedWindowLimiter({ max: 10, windowMs: 60_000, maxKeys: 5_000 });
    constructor(workspaces, entitlements, audit) {
        this.workspaces = workspaces;
        this.entitlements = entitlements ?? new entitlement_service_1.EntitlementService();
        this.audit = audit ?? new audit_service_1.AuditService();
    }
    throttle(userId) {
        if (!this.limiter.hit(userId).allowed)
            throw new app_error_1.AppError('RATE_LIMITED', 429);
    }
    /** The rendered page of a live collection of the workspace. */
    async build(workspaceId, collectionId, bodies) {
        const folders = await db_1.prisma.collection.findMany({
            where: { workspaceId, deletedAt: null },
            select: { id: true, parentId: true, name: true, description: true, sortOrder: true },
        });
        const root = folders.find((f) => f.id === collectionId);
        if (!root)
            throw new app_error_1.AppError('ROW_NOT_FOUND', 404);
        const ids = (0, docs_render_1.subtreeIds)(folders, collectionId);
        const requests = await db_1.prisma.apiRequest.findMany({
            where: { workspaceId, deletedAt: null, collectionId: { in: ids } },
            select: {
                id: true,
                collectionId: true,
                name: true,
                method: true,
                url: true,
                headers: true,
                queryParams: true,
                pathVariables: true,
                bodyType: true,
                auth: true,
                description: true,
                sortOrder: true,
                // Bodies and examples are read only when the owner opted in.
                body: bodies,
                examples: bodies,
            },
            take: shared_1.DOCS_MAX_REQUESTS + 1,
        });
        if (requests.length > shared_1.DOCS_MAX_REQUESTS)
            throw new app_error_1.AppError('DOCS_TOO_LARGE', 422);
        const inTree = new Set(ids);
        const page = (0, docs_render_1.renderDocsPage)({
            rootId: collectionId,
            folders: folders.filter((f) => inTree.has(f.id)),
            requests: requests.map((r) => ({ ...r, body: 'body' in r ? r.body : {}, examples: 'examples' in r ? r.examples : [] })),
            options: { bodies },
            publishedAt: new Date(),
        });
        if (page.htmlBytes > shared_1.DOCS_MAX_HTML_BYTES)
            throw new app_error_1.AppError('DOCS_TOO_LARGE', 422);
        return { ...page, title: root.name.slice(0, 200) };
    }
    async preview(userId, input) {
        await this.workspaces.assertRole(userId, input.workspaceId, 'OWNER');
        const { account, ws } = await this.entitlements.forWorkspace(db_1.prisma, input.workspaceId);
        await this.entitlements.assertCanPublish(db_1.prisma, account, ws, false);
        this.throttle(userId);
        const p = await this.build(input.workspaceId, input.collectionId, input.options.bodies);
        return {
            title: p.title,
            folders: p.folders,
            requests: p.requests,
            redactions: p.redactions,
            bodies: input.options.bodies,
            htmlBytes: p.htmlBytes,
            text: p.text,
        };
    }
    async publish(userId, input) {
        const { workspace } = await this.workspaces.assertRole(userId, input.workspaceId, 'OWNER');
        const { account, ws } = await this.entitlements.forWorkspace(db_1.prisma, input.workspaceId);
        await this.entitlements.assertWritable(db_1.prisma, account, ws);
        this.throttle(userId);
        // Revision first: the page may then be newer than its ETag, never older.
        const { currentRevision } = await db_1.prisma.workspace.findUniqueOrThrow({
            where: { id: input.workspaceId },
            select: { currentRevision: true },
        });
        const page = await this.build(input.workspaceId, input.collectionId, input.options.bodies);
        const key = { workspaceId_collectionId: { workspaceId: input.workspaceId, collectionId: input.collectionId } };
        const row = await db_1.prisma.$transaction(async (tx) => {
            const existing = await tx.publishedDoc.findUnique({ where: key, select: { id: true } });
            await this.entitlements.assertCanPublish(tx, account, ws, !existing);
            const data = {
                title: page.title,
                html: page.html,
                options: { bodies: input.options.bodies },
                sourceRevision: currentRevision,
                publishedBy: userId,
                offlineNotifiedAt: null, // F6b-00: back online; a later downgrade tells again
            };
            return existing
                ? tx.publishedDoc.update({ where: key, data })
                : tx.publishedDoc.create({
                    data: { ...data, slug: (0, exports.newSlug)(), workspaceId: input.workspaceId, collectionId: input.collectionId },
                });
        });
        if (workspace.ownerTeamId) {
            await this.audit.record(workspace.ownerTeamId, userId, 'DOCS_PUBLISHED', {
                workspaceId: input.workspaceId,
                collectionId: input.collectionId,
                bodies: input.options.bodies,
            });
        }
        return this.view(row);
    }
    /** Idempotent: a collection that is not published answers ok too. */
    async unpublish(userId, workspaceId, collectionId) {
        const { workspace } = await this.workspaces.assertRole(userId, workspaceId, 'OWNER');
        const { count } = await db_1.prisma.publishedDoc.deleteMany({ where: { workspaceId, collectionId } });
        if (count > 0 && workspace.ownerTeamId) {
            await this.audit.record(workspace.ownerTeamId, userId, 'DOCS_UNPUBLISHED', { workspaceId, collectionId });
        }
        return { ok: true };
    }
    /** Pages of a workspace (any member may see the links). Works after a downgrade so the owner can remove them. */
    async list(userId, workspaceId) {
        await this.workspaces.assertRole(userId, workspaceId, 'VIEWER');
        const rows = await db_1.prisma.publishedDoc.findMany({
            where: { workspaceId },
            orderBy: { publishedAt: 'desc' },
            take: shared_1.DOCS_LIST_MAX,
            select: {
                id: true,
                workspaceId: true,
                publishedBy: true,
                offlineNotifiedAt: true,
                collectionId: true,
                slug: true,
                title: true,
                options: true,
                sourceRevision: true,
                publishedAt: true,
                updatedAt: true,
            },
        });
        if (rows.length === 0)
            return { items: [] };
        // F6b-00: a plan without published pages takes them offline. Detected here
        // (read path, no timer): report the reason and tell the publisher once.
        const { account } = await this.entitlements.forWorkspace(db_1.prisma, workspaceId);
        const offline = this.entitlements.limit(account, 'publishedDocs') <= 0;
        if (offline)
            await Promise.all(rows.map((r) => (0, docs_offline_1.notifyDocsOffline)(r).catch(() => false)));
        return { items: rows.map((r) => this.view(r, offline)) };
    }
    view(r, offline = false) {
        return {
            collectionId: r.collectionId,
            slug: r.slug,
            path: `/d/${r.slug}`,
            title: r.title,
            bodies: r.options?.bodies === true,
            sourceRevision: r.sourceRevision.toString(),
            publishedAt: r.publishedAt.toISOString(),
            updatedAt: r.updatedAt.toISOString(),
            ...(offline ? { offlineReason: 'plan' } : {}),
        };
    }
};
exports.DocsService = DocsService;
exports.DocsService = DocsService = __decorate([
    (0, common_1.Injectable)(),
    __param(1, (0, common_1.Optional)()),
    __param(2, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [workspace_service_1.WorkspaceService,
        entitlement_service_1.EntitlementService,
        audit_service_1.AuditService])
], DocsService);
//# sourceMappingURL=docs.service.js.map