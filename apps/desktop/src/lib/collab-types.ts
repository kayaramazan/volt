// F5 collaboration: shapes shared by the main process (electron/core/collab)
// and the renderer (comments dialog, notifications, presence). Types only plus
// a few constants; no React, no runtime state. Server shapes follow
// docs/decisions/F5.md; they are declared here until the shared package
// exports them (the wire shapes are the contract, not these names).

import type {
  Comment,
  CommentPage as SharedCommentPage,
  CommentUser,
  NotificationInvite,
  NotificationItem as SharedNotificationItem,
  NotificationPage as SharedNotificationPage,
} from '@volt/shared';

export type CollabTable = 'request' | 'collection';
export type CollabUser = CommentUser;
export type CommentItem = Comment;
export type CommentPage = SharedCommentPage;
/** Members of the owning team for the @ picker (GET /collab/members). */
export type MemberItem = CommentUser;
export type NotificationKind = 'mention' | 'comment' | 'docs_offline';
export type NotificationItem = SharedNotificationItem;
export type InviteItem = NotificationInvite;
export type NotificationPage = SharedNotificationPage;

export type CollabErrorCode =
  | 'SIGNED_OUT'
  | 'OFFLINE'
  | 'UNSUPPORTED' // old server: no collab route
  | 'NOT_FOUND'
  | 'FORBIDDEN' // viewer / not a member
  | 'PLAN_READ_ONLY'
  | 'PLAN_LIMIT' // not on a plan with collaboration
  | 'TOO_LONG'
  | 'COMMENT_LIMIT'
  | 'RATE_LIMITED'
  | 'COMMENT_HAS_SECRET'
  | 'ABORTED'
  | 'ERROR';

export type CollabResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: Exclude<CollabErrorCode, 'COMMENT_HAS_SECRET'>; status?: number }
  | {
      ok: false;
      code: 'COMMENT_HAS_SECRET';
      /** Names of the secret variables whose values the text contains. */
      keys: string[];
      /** The text with each secret value replaced by {{key}}. */
      redacted: string;
    };

/** Desktop-only `window.volt.collab` call (electron/core/collab). */
export type CollabCall =
  | { op: 'state' }
  | { op: 'abort'; key: string }
  | { op: 'comments:list'; key: string; workspaceId: string; table: CollabTable; rowId: string; before?: string | null }
  | { op: 'comments:create'; workspaceId: string; table: CollabTable; rowId: string; body: string; allowSecret?: boolean }
  | { op: 'comments:update'; workspaceId: string; commentId: string; body: string; allowSecret?: boolean }
  | { op: 'comments:delete'; commentId: string }
  | { op: 'members'; key: string; workspaceId: string }
  | { op: 'notifications:list'; key: string; before?: string | null }
  | { op: 'notifications:read'; ids?: string[]; all?: boolean }
  /** The comments dialog for this row is open (null = closed): only then `collab:comments` is forwarded. */
  | { op: 'panel'; target: { workspaceId: string; table: CollabTable; rowId: string } | null }
  /** Which row this window announces and which rows it shows avatars for. */
  | { op: 'view'; workspaceId: string | null; announce: string | null; watch: string[] };

export interface CollabState {
  /** Workspace ids whose list item carried collab: true. */
  collab: string[];
  /** Team workspaces whose list item said collab: false (plan without collaboration: locked entry). */
  gated: string[];
  /** The server answered the unread count: show the bell. */
  available: boolean;
  unread: number;
}

/** One-way events main -> renderer (volt:event), only while the window is visible. */
export type CollabEvent =
  | { type: 'collab:flags'; collab: string[]; gated: string[] }
  | { type: 'collab:unread'; count: number; available: boolean }
  | { type: 'collab:presence'; workspaceId: string; byRow: Record<string, string[]> }
  | { type: 'collab:comments'; workspaceId: string; table: CollabTable; rowId: string };

export const COMMENT_MAX_CHARS = 4000;
export const COMMENT_PAGE_SIZE = 30;
/** Pages kept in memory while the dialog is open (F5.md: maxPages 4, 120 comments). */
export const COMMENT_MAX_PAGES = 4;
export const NOTIFICATION_PAGE_SIZE = 30;
export const NOTIFICATION_MAX_PAGES = 3;
/** Distinct viewers shown per row (the rest is "+N"). */
export const PRESENCE_MAX_USERS = 20;
