import { prisma } from '@volt/db';

/**
 * F6b-00: a published page whose account no longer has `publishedDocs` is
 * offline. The first read path that notices (public page view, owner's list)
 * tells the publisher once: `offline_notified_at` is claimed with a guarded
 * UPDATE, so two concurrent readers create one notification. No timer.
 * A republish clears the mark (DocsService.publish), so a later downgrade
 * tells again.
 */
export async function notifyDocsOffline(doc: {
  id: string;
  workspaceId: string;
  collectionId: string;
  title: string;
  publishedBy: string | null;
  offlineNotifiedAt: Date | null;
}): Promise<boolean> {
  if (doc.offlineNotifiedAt) return false;
  const claimed = await prisma.$executeRaw`
    UPDATE published_docs SET offline_notified_at = now()
    WHERE id = ${doc.id}::uuid AND offline_notified_at IS NULL`;
  if (claimed !== 1 || !doc.publishedBy) return false;
  // Only someone who can still see the workspace is told.
  const member = await prisma.workspace.findFirst({
    where: {
      id: doc.workspaceId,
      OR: [{ ownerUserId: doc.publishedBy }, { ownerTeam: { members: { some: { userId: doc.publishedBy } } } }],
    },
    select: { id: true },
  });
  if (!member) return false;
  await prisma.notification.create({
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
