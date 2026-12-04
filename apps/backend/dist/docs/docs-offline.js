"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.notifyDocsOffline = notifyDocsOffline;
const db_1 = require("@volt/db");
/**
 * F6b-00: a published page whose account no longer has `publishedDocs` is
 * offline. The first read path that notices (public page view, owner's list)
 * tells the publisher once: `offline_notified_at` is claimed with a guarded
 * UPDATE, so two concurrent readers create one notification. No timer.
 * A republish clears the mark (DocsService.publish), so a later downgrade
 * tells again.
 */
async function notifyDocsOffline(doc) {
    if (doc.offlineNotifiedAt)
        return false;
    const claimed = await db_1.prisma.$executeRaw `
    UPDATE published_docs SET offline_notified_at = now()
    WHERE id = ${doc.id}::uuid AND offline_notified_at IS NULL`;
    if (claimed !== 1 || !doc.publishedBy)
        return false;
    // Only someone who can still see the workspace is told.
    const member = await db_1.prisma.workspace.findFirst({
        where: {
            id: doc.workspaceId,
            OR: [{ ownerUserId: doc.publishedBy }, { ownerTeam: { members: { some: { userId: doc.publishedBy } } } }],
        },
        select: { id: true },
    });
    if (!member)
        return false;
    await db_1.prisma.notification.create({
        data: {
            userId: doc.publishedBy,
            kind: 'docs_offline',
            workspaceId: doc.workspaceId,
            subjectId: doc.collectionId,
            subjectTitle: doc.title.slice(0, 200),
        },
    });
    return true;
}
//# sourceMappingURL=docs-offline.js.map