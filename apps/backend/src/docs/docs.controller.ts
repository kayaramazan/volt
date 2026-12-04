import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { prisma } from '@volt/db';
import {
  DocsListQuery,
  DocsPublishInput,
  DocsUnpublishQuery,
  PLANS,
} from '@volt/shared';

import { DocsService, SLUG_RE } from './docs.service';
import { notifyDocsOffline } from './docs-offline';
import { SessionGuard } from '../auth/session.guard';
import { clientIp } from '../auth/auth.controller';
import { CurrentUser, type RequestUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod.pipe';
import { FixedWindowLimiter, ipKey } from '../common/rate-limit';
import { TtlCache } from '../common/ttl-cache';
import { EntitlementService } from '../entitlements/entitlement.service';

/** F6-04 owner endpoints. Authorization (OWNER, plan, caps) is in DocsService. */
@Controller('docs')
@UseGuards(SessionGuard)
export class DocsController {
  constructor(private readonly docs: DocsService) {}

  @Post('preview')
  @HttpCode(200)
  preview(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(DocsPublishInput)) input: DocsPublishInput,
  ) {
    return this.docs.preview(user.id, input);
  }

  @Post('publish')
  @HttpCode(200)
  publish(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(DocsPublishInput)) input: DocsPublishInput,
  ) {
    return this.docs.publish(user.id, input);
  }

  @Delete('publish')
  unpublish(
    @CurrentUser() user: RequestUser,
    @Query(new ZodValidationPipe(DocsUnpublishQuery)) q: DocsUnpublishQuery,
  ) {
    return this.docs.unpublish(user.id, q.workspaceId, q.collectionId);
  }

  @Get('publish')
  list(@CurrentUser() user: RequestUser, @Query(new ZodValidationPipe(DocsListQuery)) q: DocsListQuery) {
    return this.docs.list(user.id, q.workspaceId);
  }
}

/**
 * The public page CSP. `sandbox` (no allow-same-origin) gives the document an
 * opaque origin, so even a renderer bug could not touch the API origin's
 * cookies or storage. No script anywhere; the stylesheet is same-origin.
 */
export const DOCS_PAGE_CSP =
  "default-src 'none'; style-src 'self'; img-src https: data:; base-uri 'none'; form-action 'none'; " +
  "frame-ancestors 'none'; sandbox allow-popups allow-popups-to-escape-sandbox";

const NOT_FOUND_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow">' +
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
function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some((t) => t.trim().replace(/^W\//, '') === etag);
}

/**
 * F6-04: GET /d/:slug. No session, no cookies set or read. One indexed read
 * per view; the plan check is cached per slug (bounded, 60 s, checked on
 * read, no timer). Unknown, unpublished, soft-deleted and over-plan pages all
 * answer the same 404.
 */
@Controller('d')
export class DocsPublicController {
  private readonly entitlements: EntitlementService;
  /** 120 views per minute per client address; at most 10,000 tracked keys. */
  readonly limiter = new FixedWindowLimiter({ max: 120, windowMs: 60_000, maxKeys: 10_000 });
  /** slug -> the plan still has `publishedDocs` (LRU 500, 60 s). */
  readonly planOk = new TtlCache<boolean>(500, 60_000);

  constructor() {
    this.entitlements = new EntitlementService();
  }

  private baseHeaders(res: Response): void {
    res.setHeader('Content-Security-Policy', DOCS_PAGE_CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }

  private notFound(res: Response): void {
    this.baseHeaders(res);
    res.status(404).type('text/html; charset=utf-8').setHeader('Cache-Control', 'no-store');
    res.send(NOT_FOUND_HTML);
  }

  @Get('app.css')
  @Header('Content-Type', 'text/css; charset=utf-8')
  @Header('Content-Security-Policy', "default-src 'none'")
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'public, max-age=300')
  style(): string {
    return CSS;
  }

  @Get(':slug')
  async page(@Param('slug') slug: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.limiter.hit(ipKey(clientIp(req))).allowed) {
      this.baseHeaders(res);
      res.status(429).setHeader('Cache-Control', 'no-store');
      res.type('text/plain').send('Too many requests.');
      return;
    }
    if (!SLUG_RE.test(slug)) return this.notFound(res);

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
    } as const;
    // A revalidation needs only the revision; a first view reads the page in the same query.
    const row = await prisma.publishedDoc.findUnique({
      where: { slug },
      select: inm ? meta : { ...meta, html: true },
    });
    if (!row || row.workspace.deletedAt) return this.notFound(res);

    let ok = this.planOk.get(slug);
    if (ok === undefined) {
      const { account } = await this.entitlements.forWorkspace(prisma, row.workspaceId);
      ok = PLANS[account.eff.limits].publishedDocs > 0;
      this.planOk.set(slug, ok);
    }
    if (!ok) {
      // F6b-00: the plan lost published pages: tell the publisher once (cache miss path only).
      await notifyDocsOffline(row).catch(() => false);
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
    const html =
      'html' in row && typeof row.html === 'string'
        ? row.html
        : (await prisma.publishedDoc.findUnique({ where: { slug }, select: { html: true } }))?.html;
    if (html === undefined) return this.notFound(res);
    res.status(200).type('text/html; charset=utf-8').send(html);
  }
}
