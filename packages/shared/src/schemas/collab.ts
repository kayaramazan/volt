import { z } from 'zod';

// F5 collaboration contracts (docs/decisions/F5.md): comments, in-app
// notifications, presence and their SSE events. Shared by backend and desktop.

const uuid = z.string().uuid();

// ── Comments ─────────────────────────────────────────────

export const CommentTable = z.enum(['request', 'collection']);
export type CommentTable = z.infer<typeof CommentTable>;

export const COMMENT_BODY_MAX = 4_000;
export const COMMENT_PAGE_SIZE = 30;
export const COMMENT_MAX_PER_ROW = 1_000;
export const COMMENT_MENTIONS_MAX = 10;
/** Mention token inside a body: `<@userId>`. */
export const MENTION_TOKEN_RE = /<@([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})>/g;

export const CommentBody = z.string().trim().min(1).max(COMMENT_BODY_MAX);

export const CommentUser = z.object({ id: uuid, name: z.string() });
export type CommentUser = z.infer<typeof CommentUser>;

export const Comment = z.object({
  id: uuid,
  /** null = the author's account was deleted ("Deleted user"). */
  author: CommentUser.nullable(),
  body: z.string(),
  mentions: z.array(CommentUser),
  createdAt: z.string().datetime(),
  editedAt: z.string().datetime().nullable(),
});
export type Comment = z.infer<typeof Comment>;

export const ListCommentsInput = z.object({
  workspaceId: uuid,
  table: CommentTable,
  rowId: uuid,
  /** `nextBefore` of the previous page: comments with a smaller createdAt/id follow. */
  before: z.string().regex(/^\d{10,16}\.[0-9a-fA-F-]{36}$/).optional(),
});
export type ListCommentsInput = z.infer<typeof ListCommentsInput>;

export const CommentPage = z.object({
  comments: z.array(Comment),
  nextBefore: z.string().nullable(),
});
export type CommentPage = z.infer<typeof CommentPage>;

export const CreateCommentInput = z.object({
  workspaceId: uuid,
  table: CommentTable,
  rowId: uuid,
  body: CommentBody,
});
export type CreateCommentInput = z.infer<typeof CreateCommentInput>;

export const EditCommentInput = z.object({ body: CommentBody });
export type EditCommentInput = z.infer<typeof EditCommentInput>;

export const CollabMembers = z.array(CommentUser);
export type CollabMembers = z.infer<typeof CollabMembers>;

// ── Notifications ────────────────────────────────────────

/** `docs_offline` (F6b-00): a published docs page went offline because of the plan. */
export const NotificationKind = z.enum(['mention', 'comment', 'docs_offline']);
export type NotificationKind = z.infer<typeof NotificationKind>;

export const NOTIFICATION_PAGE_SIZE = 30;
export const NOTIFICATION_KEEP = 500;
export const NOTIFICATION_RETENTION_DAYS = 90;
export const NOTIFICATION_UNREAD_CAP = 100;
export const NOTIFICATION_EXCERPT_MAX = 140;

export const NotificationItem = z.object({
  /** BigInt id as a decimal string. */
  id: z.string(),
  kind: NotificationKind,
  actor: CommentUser.nullable(),
  workspace: z.object({ id: uuid, name: z.string() }),
  /** `docs_offline`: 'collection' (the published folder). */
  table: CommentTable,
  /** `docs_offline`: the published collection id. */
  rowId: uuid,
  /** null for `docs_offline` (no comment). */
  commentId: uuid.nullable(),
  /** `docs_offline`: the page title. */
  excerpt: z.string(),
  createdAt: z.string().datetime(),
  readAt: z.string().datetime().nullable(),
});
export type NotificationItem = z.infer<typeof NotificationItem>;

/** A pending team invite for the caller's verified email (not stored as a notification). */
export const NotificationInvite = z.object({
  id: uuid,
  teamName: z.string(),
  inviterName: z.string().nullable(),
  role: z.enum(['OWNER', 'EDITOR', 'VIEWER']),
  expiresAt: z.string().datetime(),
  code: z.string(),
});
export type NotificationInvite = z.infer<typeof NotificationInvite>;

export const NotificationPage = z.object({
  items: z.array(NotificationItem),
  /** First page only; empty afterwards. */
  invites: z.array(NotificationInvite),
  nextBefore: z.string().nullable(),
});
export type NotificationPage = z.infer<typeof NotificationPage>;

export const ListNotificationsInput = z.object({
  before: z.string().regex(/^\d{1,18}$/).optional(),
});

export const UnreadCount = z.object({ count: z.number().int().min(0).max(NOTIFICATION_UNREAD_CAP) });
export type UnreadCount = z.infer<typeof UnreadCount>;

export const MarkReadInput = z.union([
  z.object({ ids: z.array(z.string().regex(/^\d{1,18}$/)).min(1).max(100) }),
  z.object({ all: z.literal(true) }),
]);
export type MarkReadInput = z.infer<typeof MarkReadInput>;

// ── Presence ─────────────────────────────────────────────

export const PRESENCE_MAX_ENTRIES = 200;

export const PresenceEntry = z.object({
  connectionId: uuid,
  userId: uuid,
  rowId: uuid.nullable(),
});
export type PresenceEntry = z.infer<typeof PresenceEntry>;

export const PresenceInput = z.object({
  workspaceId: uuid,
  connectionId: uuid,
  rowId: uuid.nullable(),
});
export type PresenceInput = z.infer<typeof PresenceInput>;

// ── SSE events (all ids only, never comment text) ────────

/** First event of every workspace stream: this connection's id. */
export const SseHelloEvent = z.object({ type: z.literal('hello'), connectionId: uuid });
/** Sent right after `hello` on streams of workspaces with collaboration. */
export const SsePresenceSnapshotEvent = z.object({
  type: z.literal('presence:snapshot'),
  entries: z.array(PresenceEntry).max(PRESENCE_MAX_ENTRIES),
});
export const SsePresenceEvent = z.object({
  type: z.literal('presence'),
  workspaceId: uuid,
  connectionId: uuid,
  userId: uuid,
  rowId: uuid.nullable(),
  /** true = the connection closed; drop its entry. */
  gone: z.boolean().optional(),
});
export const SseCommentsEvent = z.object({
  type: z.literal('comments'),
  workspaceId: uuid,
  table: CommentTable,
  rowId: uuid,
});
/** Payload-free; sent only to the recipient's own connections. */
export const SseNotifyEvent = z.object({ type: z.literal('notify') });
