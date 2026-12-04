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
exports.DocsPublicController = exports.DOCS_PAGE_CSP = exports.DocsController = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const docs_service_1 = require("./docs.service");
const docs_offline_1 = require("./docs-offline");
const session_guard_1 = require("../auth/session.guard");
const auth_controller_1 = require("../auth/auth.controller");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
const zod_pipe_1 = require("../common/pipes/zod.pipe");
const rate_limit_1 = require("../common/rate-limit");
const ttl_cache_1 = require("../common/ttl-cache");
const entitlement_service_1 = require("../entitlements/entitlement.service");
/** F6-04 owner endpoints. Authorization (OWNER, plan, caps) is in DocsService. */
let DocsController = class DocsController {
    docs;
    constructor(docs) {
        this.docs = docs;
    }
    preview(user, input) {
        return this.docs.preview(user.id, input);
    }
    publish(user, input) {
        return this.docs.publish(user.id, input);
    }
    unpublish(user, q) {
        return this.docs.unpublish(user.id, q.workspaceId, q.collectionId);
    }
    list(user, q) {
        return this.docs.list(user.id, q.workspaceId);
    }
};
exports.DocsController = DocsController;
__decorate([
    (0, common_1.Post)('preview'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.DocsPublishInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], DocsController.prototype, "preview", null);
__decorate([
    (0, common_1.Post)('publish'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.DocsPublishInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], DocsController.prototype, "publish", null);
__decorate([
    (0, common_1.Delete)('publish'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)(new zod_pipe_1.ZodValidationPipe(shared_1.DocsUnpublishQuery))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], DocsController.prototype, "unpublish", null);
__decorate([
    (0, common_1.Get)('publish'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)(new zod_pipe_1.ZodValidationPipe(shared_1.DocsListQuery))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], DocsController.prototype, "list", null);
exports.DocsController = DocsController = __decorate([
    (0, common_1.Controller)('docs'),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __metadata("design:paramtypes", [docs_service_1.DocsService])
], DocsController);
/**
 * The public page CSP. `sandbox` (no allow-same-origin) gives the document an
 * opaque origin, so even a renderer bug could not touch the API origin's
 * cookies or storage. No script anywhere; the stylesheet is same-origin.
 */
exports.DOCS_PAGE_CSP = "default-src 'none'; style-src 'self'; img-src https: data:; base-uri 'none'; form-action 'none'; " +
    "frame-ancestors 'none'; sandbox allow-popups allow-popups-to-escape-sandbox";
const NOT_FOUND_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow">' +
    '<title>Not available</title></head><body><p>This page isn\'t available.</p></body></html>\n';
const CSS = `:root{color-scheme:light dark;--bg:#fff;--fg:#1a1a1a;--muted:#666;--border:#ddd;--code:#f4f4f5}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#eaeaea;--muted:#9a9a9a;--border:#333;--code:#1e1e20}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
a{color:inherit}
.skip{position:absolute;left:-999px}.skip:focus{left:8px;top:8px;background:var(--bg);padding:6px 10px;border:1px solid var(--border)}
.layout{display:flex;gap:32px;max-width:1100px;margin:0 auto;padding:24px 16px}
nav{flex:0 0 240px;font-size:13px}nav ul{list-style:none;margin:8px 0 0;padding:0}nav li{margin:4px 0;overflow-wrap:anywhere}
nav .toc-folder{font-weight:600;margin-top:10px}nav summary{cursor:pointer;font-weight:600}
main{flex:1;min-width:0}
h1{font-size:28px;margin:0 0 8px}h2,h3,h4{margin:32px 0 8px}
.req{border-top:1px solid var(--border);padding-top:8px;margin-top:24px}
.line{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.url{overflow-wrap:anywhere;word-break:break-all}
.m{font:600 12px/1 ui-monospace,Menlo,monospace;padding:4px 6px;border:1px solid var(--border);border-radius:4px}
code,pre{font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;background:var(--code);border-radius:4px}
code{padding:1px 4px}pre{padding:10px;overflow:auto;max-width:100%}pre code{padding:0;background:none}
table{border-collapse:collapse;width:100%;font-size:13px;margin:4px 0 12px}
th,td{border:1px solid var(--border);padding:4px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
.label{color:var(--muted);font-size:12px;margin:12px 0 4px;text-transform:uppercase;letter-spacing:.04em}
.meta{color:var(--muted);font-size:13px}
.md img{max-width:100%}
footer{max-width:1100px;margin:0 auto;padding:16px;color:var(--muted);font-size:12px;border-top:1px solid var(--border)}
@media (max-width:720px){.layout{flex-direction:column}nav{flex:none}}
`;
/** Weak/strong ETag list match. */
function etagMatches(header, etag) {
    if (!header)
        return false;
    return header.split(',').some((t) => t.trim().replace(/^W\//, '') === etag);
}
/**
 * F6-04: GET /d/:slug. No session, no cookies set or read. One indexed read
 * per view; the plan check is cached per slug (bounded, 60 s, checked on
 * read, no timer). Unknown, unpublished, soft-deleted and over-plan pages all
 * answer the same 404.
 */
let DocsPublicController = class DocsPublicController {
    entitlements;
    /** 120 views per minute per client address; at most 10,000 tracked keys. */
    limiter = new rate_limit_1.FixedWindowLimiter({ max: 120, windowMs: 60_000, maxKeys: 10_000 });
    /** slug -> the plan still has `publishedDocs` (LRU 500, 60 s). */
    planOk = new ttl_cache_1.TtlCache(500, 60_000);
    constructor() {
        this.entitlements = new entitlement_service_1.EntitlementService();
    }
    baseHeaders(res) {
        res.setHeader('Content-Security-Policy', exports.DOCS_PAGE_CSP);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    notFound(res) {
        this.baseHeaders(res);
        res.status(404).type('text/html; charset=utf-8').setHeader('Cache-Control', 'no-store');
        res.send(NOT_FOUND_HTML);
    }
    style() {
        return CSS;
    }
    async page(slug, req, res) {
        if (!this.limiter.hit((0, rate_limit_1.ipKey)((0, auth_controller_1.clientIp)(req))).allowed) {
            this.baseHeaders(res);
            res.status(429).setHeader('Cache-Control', 'no-store');
            res.type('text/plain').send('Too many requests.');
            return;
        }
        if (!docs_service_1.SLUG_RE.test(slug))
            return this.notFound(res);
        const inm = req.headers['if-none-match'];
        const meta = {
            id: true,
            collectionId: true,
            title: true,
            publishedBy: true,
            offlineNotifiedAt: true,
            workspaceId: true,
            sourceRevision: true,
            updatedAt: true,
            workspace: { select: { deletedAt: true } },
        };
        // A revalidation needs only the revision; a first view reads the page in the same query.
        const row = await db_1.prisma.publishedDoc.findUnique({
            where: { slug },
            select: inm ? meta : { ...meta, html: true },
        });
        if (!row || row.workspace.deletedAt)
            return this.notFound(res);
        let ok = this.planOk.get(slug);
        if (ok === undefined) {
            const { account } = await this.entitlements.forWorkspace(db_1.prisma, row.workspaceId);
            ok = shared_1.PLANS[account.eff.limits].publishedDocs > 0;
            this.planOk.set(slug, ok);
        }
        if (!ok) {
            // F6b-00: the plan lost published pages: tell the publisher once (cache miss path only).
            await (0, docs_offline_1.notifyDocsOffline)(row).catch(() => false);
            return this.notFound(res);
        }
        const etag = `"${row.sourceRevision}-${row.updatedAt.getTime().toString(36)}"`;
        this.baseHeaders(res);
        res.setHeader('Cache-Control', 'public, max-age=60');
        res.setHeader('ETag', etag);
        if (etagMatches(inm, etag)) {
            res.status(304).end();
            return;
        }
        const html = 'html' in row && typeof row.html === 'string'
            ? row.html
            : (await db_1.prisma.publishedDoc.findUnique({ where: { slug }, select: { html: true } }))?.html;
        if (html === undefined)
            return this.notFound(res);
        res.status(200).type('text/html; charset=utf-8').send(html);
    }
};
exports.DocsPublicController = DocsPublicController;
__decorate([
    (0, common_1.Get)('app.css'),
    (0, common_1.Header)('Content-Type', 'text/css; charset=utf-8'),
    (0, common_1.Header)('Content-Security-Policy', "default-src 'none'"),
    (0, common_1.Header)('X-Content-Type-Options', 'nosniff'),
    (0, common_1.Header)('Cache-Control', 'public, max-age=300'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", String)
], DocsPublicController.prototype, "style", null);
__decorate([
    (0, common_1.Get)(':slug'),
    __param(0, (0, common_1.Param)('slug')),
    __param(1, (0, common_1.Req)()),
    __param(2, (0, common_1.Res)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, Object]),
    __metadata("design:returntype", Promise)
], DocsPublicController.prototype, "page", null);
exports.DocsPublicController = DocsPublicController = __decorate([
    (0, common_1.Controller)('d'),
    __metadata("design:paramtypes", [])
], DocsPublicController);
//# sourceMappingURL=docs.controller.js.map