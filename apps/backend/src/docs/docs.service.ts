import { Injectable, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { prisma } from '@volt/db';
import {
  DOCS_LIST_MAX,
  DOCS_MAX_HTML_BYTES,
  DOCS_MAX_REQUESTS,
  type DocsPreview,
  type DocsPublishInput,
  type PublishedDocView,
} from '@volt/shared';

import { AppError } from '../common/app.error';
import { FixedWindowLimiter } from '../common/rate-limit';
import { AuditService } from '../audit/audit.service';
import { EntitlementService } from '../entitlements/entitlement.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { notifyDocsOffline } from './docs-offline';
import { renderDocsPage, subtreeIds, type DocsPage } from './docs-render';

/** Slug: 128 random bits, 22 chars base64url. */
export const SLUG_RE = /^[A-Za-z0-9_-]{22}$/;
export const newSlug = (): string => randomBytes(16).toString('base64url');

/**
 * F6-04: publish a collection as a public documentation page (snapshot).
 * OWNER only (personal workspace: its owner). The page is rendered once here
 * and stored; serving is in DocsPublicController.
 */
@Injectable()
export class DocsService {
  private readonly entitlements: EntitlementService;
  private readonly audit: AuditService;
  /** 10 preview or publish calls per minute per user (bounded, no timer). */
  readonly limiter = new FixedWindowLimiter({ max: 10, windowMs: 60_000, maxKeys: 5_000 });

  constructor(
    private readonly workspaces: WorkspaceService,
    @Optional() entitlements?: EntitlementService,
    @Optional() audit?: AuditService,
  ) {
    this.entitlements = entitlements ?? new EntitlementService();
    this.audit = audit ?? new AuditService();
  }

  private throttle(userId: string): void {
    if (!this.limiter.hit(userId).allowed) throw new AppError('RATE_LIMITED', 429);
  }

  /** The rendered page of a live collection of the workspace. */
  async build(workspaceId: string, collectionId: string, bodies: boolean): Promise<DocsPage & { title: string }> {
    const folders = await prisma.collection.findMany({
      where: { workspaceId, deletedAt: null },
      select: { id: true, parentId: true, name: true, description: true, sortOrder: true },
    });
    const root = folders.find((f) => f.id === collectionId);
    if (!root) throw new AppError('ROW_NOT_FOUND', 404);
    const ids = subtreeIds(folders, collectionId);
    const requests = await prisma.apiRequest.findMany({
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
      take: DOCS_MAX_REQUESTS + 1,
    });
    if (requests.length > DOCS_MAX_REQUESTS) throw new AppError('DOCS_TOO_LARGE', 422);
    const inTree = new Set(ids);
    const page = renderDocsPage({
      rootId: collectionId,
      folders: folders.filter((f) => inTree.has(f.id)),
      requests: requests.map((r) => ({ ...r, body: 'body' in r ? r.body : {}, examples: 'examples' in r ? r.examples : [] })),
      options: { bodies },
      publishedAt: new Date(),
    });
    if (page.htmlBytes > DOCS_MAX_HTML_BYTES) throw new AppError('DOCS_TOO_LARGE', 422);
    return { ...page, title: root.name.slice(0, 200) };
  }

  async preview(userId: string, input: DocsPublishInput): Promise<DocsPreview> {
    await this.workspaces.assertRole(userId, input.workspaceId, 'OWNER');
    const { account, ws } = await this.entitlements.forWorkspace(prisma, input.workspaceId);
    await this.entitlements.assertCanPublish(prisma, account, ws, false);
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

  async publish(userId: string, input: DocsPublishInput): Promise<PublishedDocView> {
    const { workspace } = await this.workspaces.assertRole(userId, input.workspaceId, 'OWNER');
    const { account, ws } = await this.entitlements.forWorkspace(prisma, input.workspaceId);
    await this.entitlements.assertWritable(prisma, account, ws);
    this.throttle(userId);
    // Revision first: the page may then be newer than its ETag, never older.
    const { currentRevision } = await prisma.workspace.findUniqueOrThrow({
      where: { id: input.workspaceId },
      select: { currentRevision: true },
    });
    const page = await this.build(input.workspaceId, input.collectionId, input.options.bodies);
    const key = { workspaceId_collectionId: { workspaceId: input.workspaceId, collectionId: input.collectionId } };
    const row = await prisma.$transaction(async (tx) => {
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
            data: { ...data, slug: newSlug(), workspaceId: input.workspaceId, collectionId: input.collectionId },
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
  async unpublish(userId: string, workspaceId: string, collectionId: string): Promise<{ ok: true }> {
    const { workspace } = await this.workspaces.assertRole(userId, workspaceId, 'OWNER');
    const { count } = await prisma.publishedDoc.deleteMany({ where: { workspaceId, collectionId } });
    if (count > 0 && workspace.ownerTeamId) {
      await this.audit.record(workspace.ownerTeamId, userId, 'DOCS_UNPUBLISHED', { workspaceId, collectionId });
    }
    return { ok: true };
  }

  /** Pages of a workspace (any member may see the links). Works after a downgrade so the owner can remove them. */
  async list(userId: string, workspaceId: string): Promise<{ items: PublishedDocView[] }> {
    await this.workspaces.assertRole(userId, workspaceId, 'VIEWER');
    const rows = await prisma.publishedDoc.findMany({
      where: { workspaceId },
      orderBy: { publishedAt: 'desc' },
      take: DOCS_LIST_MAX,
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
    if (rows.length === 0) return { items: [] };
    // F6b-00: a plan without published pages takes them offline. Detected here
    // (read path, no timer): report the reason and tell the publisher once.
    const { account } = await this.entitlements.forWorkspace(prisma, workspaceId);
    const offline = this.entitlements.limit(account, 'publishedDocs') <= 0;
    if (offline) await Promise.all(rows.map((r) => notifyDocsOffline(r).catch(() => false)));
    return { items: rows.map((r) => this.view(r, offline)) };
  }

  private view(r: {
    collectionId: string;
    slug: string;
    title: string;
    options: unknown;
    sourceRevision: bigint;
    publishedAt: Date;
    updatedAt: Date;
  }, offline = false): PublishedDocView {
    return {
      collectionId: r.collectionId,
      slug: r.slug,
      path: `/d/${r.slug}`,
      title: r.title,
      bodies: (r.options as { bodies?: boolean } | null)?.bodies === true,
      sourceRevision: r.sourceRevision.toString(),
      publishedAt: r.publishedAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      ...(offline ? { offlineReason: 'plan' as const } : {}),
    };
  }
}
