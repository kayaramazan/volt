import { z } from 'zod';
export declare const CommentTable: z.ZodEnum<["request", "collection"]>;
export type CommentTable = z.infer<typeof CommentTable>;
export declare const COMMENT_BODY_MAX = 4000;
export declare const COMMENT_PAGE_SIZE = 30;
export declare const COMMENT_MAX_PER_ROW = 1000;
export declare const COMMENT_MENTIONS_MAX = 10;
/** Mention token inside a body: `<@userId>`. */
export declare const MENTION_TOKEN_RE: RegExp;
export declare const CommentBody: z.ZodString;
export declare const CommentUser: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
}, {
    name: string;
    id: string;
}>;
export type CommentUser = z.infer<typeof CommentUser>;
export declare const Comment: z.ZodObject<{
    id: z.ZodString;
    /** null = the author's account was deleted ("Deleted user"). */
    author: z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
    }, {
        name: string;
        id: string;
    }>>;
    body: z.ZodString;
    mentions: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
    }, {
        name: string;
        id: string;
    }>, "many">;
    createdAt: z.ZodString;
    editedAt: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    id: string;
    createdAt: string;
    body: string;
    author: {
        name: string;
        id: string;
    } | null;
    mentions: {
        name: string;
        id: string;
    }[];
    editedAt: string | null;
}, {
    id: string;
    createdAt: string;
    body: string;
    author: {
        name: string;
        id: string;
    } | null;
    mentions: {
        name: string;
        id: string;
    }[];
    editedAt: string | null;
}>;
export type Comment = z.infer<typeof Comment>;
export declare const ListCommentsInput: z.ZodObject<{
    workspaceId: z.ZodString;
    table: z.ZodEnum<["request", "collection"]>;
    rowId: z.ZodString;
    /** `nextBefore` of the previous page: comments with a smaller createdAt/id follow. */
    before: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection";
    workspaceId: string;
    rowId: string;
    before?: string | undefined;
}, {
    table: "request" | "collection";
    workspaceId: string;
    rowId: string;
    before?: string | undefined;
}>;
export type ListCommentsInput = z.infer<typeof ListCommentsInput>;
export declare const CommentPage: z.ZodObject<{
    comments: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        /** null = the author's account was deleted ("Deleted user"). */
        author: z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
        }, {
            name: string;
            id: string;
        }>>;
        body: z.ZodString;
        mentions: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
        }, {
            name: string;
            id: string;
        }>, "many">;
        createdAt: z.ZodString;
        editedAt: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        createdAt: string;
        body: string;
        author: {
            name: string;
            id: string;
        } | null;
        mentions: {
            name: string;
            id: string;
        }[];
        editedAt: string | null;
    }, {
        id: string;
        createdAt: string;
        body: string;
        author: {
            name: string;
            id: string;
        } | null;
        mentions: {
            name: string;
            id: string;
        }[];
        editedAt: string | null;
    }>, "many">;
    nextBefore: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    comments: {
        id: string;
        createdAt: string;
        body: string;
        author: {
            name: string;
            id: string;
        } | null;
        mentions: {
            name: string;
            id: string;
        }[];
        editedAt: string | null;
    }[];
    nextBefore: string | null;
}, {
    comments: {
        id: string;
        createdAt: string;
        body: string;
        author: {
            name: string;
            id: string;
        } | null;
        mentions: {
            name: string;
            id: string;
        }[];
        editedAt: string | null;
    }[];
    nextBefore: string | null;
}>;
export type CommentPage = z.infer<typeof CommentPage>;
export declare const CreateCommentInput: z.ZodObject<{
    workspaceId: z.ZodString;
    table: z.ZodEnum<["request", "collection"]>;
    rowId: z.ZodString;
    body: z.ZodString;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection";
    workspaceId: string;
    body: string;
    rowId: string;
}, {
    table: "request" | "collection";
    workspaceId: string;
    body: string;
    rowId: string;
}>;
export type CreateCommentInput = z.infer<typeof CreateCommentInput>;
export declare const EditCommentInput: z.ZodObject<{
    body: z.ZodString;
}, "strip", z.ZodTypeAny, {
    body: string;
}, {
    body: string;
}>;
export type EditCommentInput = z.infer<typeof EditCommentInput>;
export declare const CollabMembers: z.ZodArray<z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
}, "strip", z.ZodTypeAny, {
    name: string;
    id: string;
}, {
    name: string;
    id: string;
}>, "many">;
export type CollabMembers = z.infer<typeof CollabMembers>;
/** `docs_offline` (F6b-00): a published docs page went offline because of the plan. */
export declare const NotificationKind: z.ZodEnum<["mention", "comment", "docs_offline"]>;
export type NotificationKind = z.infer<typeof NotificationKind>;
export declare const NOTIFICATION_PAGE_SIZE = 30;
export declare const NOTIFICATION_KEEP = 500;
export declare const NOTIFICATION_RETENTION_DAYS = 90;
export declare const NOTIFICATION_UNREAD_CAP = 100;
export declare const NOTIFICATION_EXCERPT_MAX = 140;
export declare const NotificationItem: z.ZodObject<{
    /** BigInt id as a decimal string. */
    id: z.ZodString;
    kind: z.ZodEnum<["mention", "comment", "docs_offline"]>;
    actor: z.ZodNullable<z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
    }, {
        name: string;
        id: string;
    }>>;
    workspace: z.ZodObject<{
        id: z.ZodString;
        name: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        name: string;
        id: string;
    }, {
        name: string;
        id: string;
    }>;
    /** `docs_offline`: 'collection' (the published folder). */
    table: z.ZodEnum<["request", "collection"]>;
    /** `docs_offline`: the published collection id. */
    rowId: z.ZodString;
    /** null for `docs_offline` (no comment). */
    commentId: z.ZodNullable<z.ZodString>;
    /** `docs_offline`: the page title. */
    excerpt: z.ZodString;
    createdAt: z.ZodString;
    readAt: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection";
    id: string;
    kind: "mention" | "comment" | "docs_offline";
    createdAt: string;
    rowId: string;
    actor: {
        name: string;
        id: string;
    } | null;
    workspace: {
        name: string;
        id: string;
    };
    commentId: string | null;
    excerpt: string;
    readAt: string | null;
}, {
    table: "request" | "collection";
    id: string;
    kind: "mention" | "comment" | "docs_offline";
    createdAt: string;
    rowId: string;
    actor: {
        name: string;
        id: string;
    } | null;
    workspace: {
        name: string;
        id: string;
    };
    commentId: string | null;
    excerpt: string;
    readAt: string | null;
}>;
export type NotificationItem = z.infer<typeof NotificationItem>;
/** A pending team invite for the caller's verified email (not stored as a notification). */
export declare const NotificationInvite: z.ZodObject<{
    id: z.ZodString;
    teamName: z.ZodString;
    inviterName: z.ZodNullable<z.ZodString>;
    role: z.ZodEnum<["OWNER", "EDITOR", "VIEWER"]>;
    expiresAt: z.ZodString;
    code: z.ZodString;
}, "strip", z.ZodTypeAny, {
    code: string;
    id: string;
    role: "OWNER" | "EDITOR" | "VIEWER";
    expiresAt: string;
    teamName: string;
    inviterName: string | null;
}, {
    code: string;
    id: string;
    role: "OWNER" | "EDITOR" | "VIEWER";
    expiresAt: string;
    teamName: string;
    inviterName: string | null;
}>;
export type NotificationInvite = z.infer<typeof NotificationInvite>;
export declare const NotificationPage: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        /** BigInt id as a decimal string. */
        id: z.ZodString;
        kind: z.ZodEnum<["mention", "comment", "docs_offline"]>;
        actor: z.ZodNullable<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
        }, {
            name: string;
            id: string;
        }>>;
        workspace: z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            name: string;
            id: string;
        }, {
            name: string;
            id: string;
        }>;
        /** `docs_offline`: 'collection' (the published folder). */
        table: z.ZodEnum<["request", "collection"]>;
        /** `docs_offline`: the published collection id. */
        rowId: z.ZodString;
        /** null for `docs_offline` (no comment). */
        commentId: z.ZodNullable<z.ZodString>;
        /** `docs_offline`: the page title. */
        excerpt: z.ZodString;
        createdAt: z.ZodString;
        readAt: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        table: "request" | "collection";
        id: string;
        kind: "mention" | "comment" | "docs_offline";
        createdAt: string;
        rowId: string;
        actor: {
            name: string;
            id: string;
        } | null;
        workspace: {
            name: string;
            id: string;
        };
        commentId: string | null;
        excerpt: string;
        readAt: string | null;
    }, {
        table: "request" | "collection";
        id: string;
        kind: "mention" | "comment" | "docs_offline";
        createdAt: string;
        rowId: string;
        actor: {
            name: string;
            id: string;
        } | null;
        workspace: {
            name: string;
            id: string;
        };
        commentId: string | null;
        excerpt: string;
        readAt: string | null;
    }>, "many">;
    /** First page only; empty afterwards. */
    invites: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        teamName: z.ZodString;
        inviterName: z.ZodNullable<z.ZodString>;
        role: z.ZodEnum<["OWNER", "EDITOR", "VIEWER"]>;
        expiresAt: z.ZodString;
        code: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        code: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
        expiresAt: string;
        teamName: string;
        inviterName: string | null;
    }, {
        code: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
        expiresAt: string;
        teamName: string;
        inviterName: string | null;
    }>, "many">;
    nextBefore: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    items: {
        table: "request" | "collection";
        id: string;
        kind: "mention" | "comment" | "docs_offline";
        createdAt: string;
        rowId: string;
        actor: {
            name: string;
            id: string;
        } | null;
        workspace: {
            name: string;
            id: string;
        };
        commentId: string | null;
        excerpt: string;
        readAt: string | null;
    }[];
    nextBefore: string | null;
    invites: {
        code: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
        expiresAt: string;
        teamName: string;
        inviterName: string | null;
    }[];
}, {
    items: {
        table: "request" | "collection";
        id: string;
        kind: "mention" | "comment" | "docs_offline";
        createdAt: string;
        rowId: string;
        actor: {
            name: string;
            id: string;
        } | null;
        workspace: {
            name: string;
            id: string;
        };
        commentId: string | null;
        excerpt: string;
        readAt: string | null;
    }[];
    nextBefore: string | null;
    invites: {
        code: string;
        id: string;
        role: "OWNER" | "EDITOR" | "VIEWER";
        expiresAt: string;
        teamName: string;
        inviterName: string | null;
    }[];
}>;
export type NotificationPage = z.infer<typeof NotificationPage>;
export declare const ListNotificationsInput: z.ZodObject<{
    before: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    before?: string | undefined;
}, {
    before?: string | undefined;
}>;
export declare const UnreadCount: z.ZodObject<{
    count: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    count: number;
}, {
    count: number;
}>;
export type UnreadCount = z.infer<typeof UnreadCount>;
export declare const MarkReadInput: z.ZodUnion<[z.ZodObject<{
    ids: z.ZodArray<z.ZodString, "many">;
}, "strip", z.ZodTypeAny, {
    ids: string[];
}, {
    ids: string[];
}>, z.ZodObject<{
    all: z.ZodLiteral<true>;
}, "strip", z.ZodTypeAny, {
    all: true;
}, {
    all: true;
}>]>;
export type MarkReadInput = z.infer<typeof MarkReadInput>;
export declare const PRESENCE_MAX_ENTRIES = 200;
export declare const PresenceEntry: z.ZodObject<{
    connectionId: z.ZodString;
    userId: z.ZodString;
    rowId: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    userId: string;
    rowId: string | null;
    connectionId: string;
}, {
    userId: string;
    rowId: string | null;
    connectionId: string;
}>;
export type PresenceEntry = z.infer<typeof PresenceEntry>;
export declare const PresenceInput: z.ZodObject<{
    workspaceId: z.ZodString;
    connectionId: z.ZodString;
    rowId: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    workspaceId: string;
    rowId: string | null;
    connectionId: string;
}, {
    workspaceId: string;
    rowId: string | null;
    connectionId: string;
}>;
export type PresenceInput = z.infer<typeof PresenceInput>;
/** First event of every workspace stream: this connection's id. */
export declare const SseHelloEvent: z.ZodObject<{
    type: z.ZodLiteral<"hello">;
    connectionId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    type: "hello";
    connectionId: string;
}, {
    type: "hello";
    connectionId: string;
}>;
/** Sent right after `hello` on streams of workspaces with collaboration. */
export declare const SsePresenceSnapshotEvent: z.ZodObject<{
    type: z.ZodLiteral<"presence:snapshot">;
    entries: z.ZodArray<z.ZodObject<{
        connectionId: z.ZodString;
        userId: z.ZodString;
        rowId: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }, {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    type: "presence:snapshot";
    entries: {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }[];
}, {
    type: "presence:snapshot";
    entries: {
        userId: string;
        rowId: string | null;
        connectionId: string;
    }[];
}>;
export declare const SsePresenceEvent: z.ZodObject<{
    type: z.ZodLiteral<"presence">;
    workspaceId: z.ZodString;
    connectionId: z.ZodString;
    userId: z.ZodString;
    rowId: z.ZodNullable<z.ZodString>;
    /** true = the connection closed; drop its entry. */
    gone: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    type: "presence";
    workspaceId: string;
    userId: string;
    rowId: string | null;
    connectionId: string;
    gone?: boolean | undefined;
}, {
    type: "presence";
    workspaceId: string;
    userId: string;
    rowId: string | null;
    connectionId: string;
    gone?: boolean | undefined;
}>;
export declare const SseCommentsEvent: z.ZodObject<{
    type: z.ZodLiteral<"comments">;
    workspaceId: z.ZodString;
    table: z.ZodEnum<["request", "collection"]>;
    rowId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    table: "request" | "collection";
    type: "comments";
    workspaceId: string;
    rowId: string;
}, {
    table: "request" | "collection";
    type: "comments";
    workspaceId: string;
    rowId: string;
}>;
/** Payload-free; sent only to the recipient's own connections. */
export declare const SseNotifyEvent: z.ZodObject<{
    type: z.ZodLiteral<"notify">;
}, "strip", z.ZodTypeAny, {
    type: "notify";
}, {
    type: "notify";
}>;
