"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SseNotifyEvent = exports.SseCommentsEvent = exports.SsePresenceEvent = exports.SsePresenceSnapshotEvent = exports.SseHelloEvent = exports.PresenceInput = exports.PresenceEntry = exports.PRESENCE_MAX_ENTRIES = exports.MarkReadInput = exports.UnreadCount = exports.ListNotificationsInput = exports.NotificationPage = exports.NotificationInvite = exports.NotificationItem = exports.NOTIFICATION_EXCERPT_MAX = exports.NOTIFICATION_UNREAD_CAP = exports.NOTIFICATION_RETENTION_DAYS = exports.NOTIFICATION_KEEP = exports.NOTIFICATION_PAGE_SIZE = exports.NotificationKind = exports.CollabMembers = exports.EditCommentInput = exports.CreateCommentInput = exports.CommentPage = exports.ListCommentsInput = exports.Comment = exports.CommentUser = exports.CommentBody = exports.MENTION_TOKEN_RE = exports.COMMENT_MENTIONS_MAX = exports.COMMENT_MAX_PER_ROW = exports.COMMENT_PAGE_SIZE = exports.COMMENT_BODY_MAX = exports.CommentTable = void 0;
const zod_1 = require("zod");
// F5 collaboration contracts (docs/decisions/F5.md): comments, in-app
// notifications, presence and their SSE events. Shared by backend and desktop.
const uuid = zod_1.z.string().uuid();
// ── Comments ─────────────────────────────────────────────
exports.CommentTable = zod_1.z.enum(['request', 'collection']);
exports.COMMENT_BODY_MAX = 4_000;
exports.COMMENT_PAGE_SIZE = 30;
exports.COMMENT_MAX_PER_ROW = 1_000;
exports.COMMENT_MENTIONS_MAX = 10;
/** Mention token inside a body: `<@userId>`. */
exports.MENTION_TOKEN_RE = /<@([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})>/g;
exports.CommentBody = zod_1.z.string().trim().min(1).max(exports.COMMENT_BODY_MAX);
exports.CommentUser = zod_1.z.object({ id: uuid, name: zod_1.z.string() });
exports.Comment = zod_1.z.object({
    id: uuid,
    /** null = the author's account was deleted ("Deleted user"). */
    author: exports.CommentUser.nullable(),
    body: zod_1.z.string(),
    mentions: zod_1.z.array(exports.CommentUser),
    createdAt: zod_1.z.string().datetime(),
    editedAt: zod_1.z.string().datetime().nullable(),
});
exports.ListCommentsInput = zod_1.z.object({
    workspaceId: uuid,
    table: exports.CommentTable,
    rowId: uuid,
    /** `nextBefore` of the previous page: comments with a smaller createdAt/id follow. */
    before: zod_1.z.string().regex(/^\d{10,16}\.[0-9a-fA-F-]{36}$/).optional(),
});
exports.CommentPage = zod_1.z.object({
    comments: zod_1.z.array(exports.Comment),
    nextBefore: zod_1.z.string().nullable(),
});
exports.CreateCommentInput = zod_1.z.object({
    workspaceId: uuid,
    table: exports.CommentTable,
    rowId: uuid,
    body: exports.CommentBody,
});
exports.EditCommentInput = zod_1.z.object({ body: exports.CommentBody });
exports.CollabMembers = zod_1.z.array(exports.CommentUser);
// ── Notifications ────────────────────────────────────────
/** `docs_offline` (F6b-00): a published docs page went offline because of the plan. */
exports.NotificationKind = zod_1.z.enum(['mention', 'comment', 'docs_offline']);
exports.NOTIFICATION_PAGE_SIZE = 30;
exports.NOTIFICATION_KEEP = 500;
exports.NOTIFICATION_RETENTION_DAYS = 90;
exports.NOTIFICATION_UNREAD_CAP = 100;
exports.NOTIFICATION_EXCERPT_MAX = 140;
exports.NotificationItem = zod_1.z.object({
    /** BigInt id as a decimal string. */
    id: zod_1.z.string(),
    kind: exports.NotificationKind,
    actor: exports.CommentUser.nullable(),
    workspace: zod_1.z.object({ id: uuid, name: zod_1.z.string() }),
    /** `docs_offline`: 'collection' (the published folder). */
    table: exports.CommentTable,
    /** `docs_offline`: the published collection id. */
    rowId: uuid,
    /** null for `docs_offline` (no comment). */
    commentId: uuid.nullable(),
    /** `docs_offline`: the page title. */
    excerpt: zod_1.z.string(),
    createdAt: zod_1.z.string().datetime(),
    readAt: zod_1.z.string().datetime().nullable(),
});
/** A pending team invite for the caller's verified email (not stored as a notification). */
exports.NotificationInvite = zod_1.z.object({
    id: uuid,
    teamName: zod_1.z.string(),
    inviterName: zod_1.z.string().nullable(),
    role: zod_1.z.enum(['OWNER', 'EDITOR', 'VIEWER']),
    expiresAt: zod_1.z.string().datetime(),
    code: zod_1.z.string(),
});
exports.NotificationPage = zod_1.z.object({
    items: zod_1.z.array(exports.NotificationItem),
    /** First page only; empty afterwards. */
    invites: zod_1.z.array(exports.NotificationInvite),
    nextBefore: zod_1.z.string().nullable(),
});
exports.ListNotificationsInput = zod_1.z.object({
    before: zod_1.z.string().regex(/^\d{1,18}$/).optional(),
});
exports.UnreadCount = zod_1.z.object({ count: zod_1.z.number().int().min(0).max(exports.NOTIFICATION_UNREAD_CAP) });
exports.MarkReadInput = zod_1.z.union([
    zod_1.z.object({ ids: zod_1.z.array(zod_1.z.string().regex(/^\d{1,18}$/)).min(1).max(100) }),
    zod_1.z.object({ all: zod_1.z.literal(true) }),
]);
// ── Presence ─────────────────────────────────────────────
exports.PRESENCE_MAX_ENTRIES = 200;
exports.PresenceEntry = zod_1.z.object({
    connectionId: uuid,
    userId: uuid,
    rowId: uuid.nullable(),
});
exports.PresenceInput = zod_1.z.object({
    workspaceId: uuid,
    connectionId: uuid,
    rowId: uuid.nullable(),
});
// ── SSE events (all ids only, never comment text) ────────
/** First event of every workspace stream: this connection's id. */
exports.SseHelloEvent = zod_1.z.object({ type: zod_1.z.literal('hello'), connectionId: uuid });
/** Sent right after `hello` on streams of workspaces with collaboration. */
exports.SsePresenceSnapshotEvent = zod_1.z.object({
    type: zod_1.z.literal('presence:snapshot'),
    entries: zod_1.z.array(exports.PresenceEntry).max(exports.PRESENCE_MAX_ENTRIES),
});
exports.SsePresenceEvent = zod_1.z.object({
    type: zod_1.z.literal('presence'),
    workspaceId: uuid,
    connectionId: uuid,
    userId: uuid,
    rowId: uuid.nullable(),
    /** true = the connection closed; drop its entry. */
    gone: zod_1.z.boolean().optional(),
});
exports.SseCommentsEvent = zod_1.z.object({
    type: zod_1.z.literal('comments'),
    workspaceId: uuid,
    table: exports.CommentTable,
    rowId: uuid,
});
/** Payload-free; sent only to the recipient's own connections. */
exports.SseNotifyEvent = zod_1.z.object({ type: zod_1.z.literal('notify') });
//# sourceMappingURL=collab.js.map