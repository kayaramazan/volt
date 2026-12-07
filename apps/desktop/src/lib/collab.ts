// F5 collaboration: pure helpers and copy for the comments dialog, the
// notifications list and the presence avatars (docs/decisions/F5-ui.md,
// F5.md). No React, no timers: relative times are computed when a row
// renders, never ticked.

import type {
  CollabErrorCode,
  CollabUser,
  CommentItem,
  CommentPage,
  NotificationItem,
  NotificationPage,
} from '@/lib/collab-types';
import {
  COMMENT_MAX_CHARS,
  COMMENT_MAX_PAGES,
  NOTIFICATION_MAX_PAGES,
  PRESENCE_MAX_USERS,
} from '@/lib/collab-types';

// ─────────────────────────────────────────────────────────
// Copy (F5-ui.md; the 4,000 char limit and flat list come from F5.md)
// ─────────────────────────────────────────────────────────

export const COMMENT_COPY = {
  title: 'Comments',
  loading: 'Loading comments…',
  emptyEditor: 'No comments yet. Start the conversation.',
  emptyReadOnly: 'No comments yet.',
  loadError: "Couldn't load comments.",
  sendError: "Couldn't send your comment. Try again.",
  placeholder: 'Write a comment. Type @ to mention.',
  hint: 'Ctrl/Cmd+Enter to send',
  offline: "You're offline. Comments need an internet connection.",
  planReadOnly: 'This workspace is read-only because of your plan.',
  upsell: 'Comments are available on the Business plan.',
  adminNote: 'Ask your company admin to upgrade.',
  noMembers: 'Members unavailable. Mentions are off for now.',
  noMatch: 'No matching members',
  hiddenOlder: 'Older comments are hidden to keep Chita fast. Close and reopen to start from the latest.',
  deletedUser: 'Deleted user',
  unknownMention: '@unknown',
  notSynced: 'Comments are available once this item has synced.',
  secretTitle: 'This comment contains a secret value.',
} as const;

export const NOTIFY_COPY = {
  title: 'Notifications',
  loading: 'Loading notifications…',
  empty: "You're all caught up.",
  loadError: "Couldn't load notifications.",
  markError: "Couldn't update notifications. Try again.",
  offline: "You're offline. Notifications will update when you reconnect.",
  offlineMark: 'Connect to the internet to mark as read.',
  gone: 'This item is no longer available.',
  hiddenOlder: 'Older notifications are hidden. Close and reopen to start from the latest.',
} as const;

export const COMMENT_ERRORS: Partial<Record<CollabErrorCode, string>> = {
  OFFLINE: COMMENT_COPY.offline,
  TOO_LONG: `Comments can be up to ${COMMENT_MAX_CHARS.toLocaleString('en-US')} characters.`,
  COMMENT_LIMIT: 'This item has reached its comment limit.',
  RATE_LIMITED: "You're commenting too fast. Try again in a minute.",
  PLAN_READ_ONLY: COMMENT_COPY.planReadOnly,
  PLAN_LIMIT: COMMENT_COPY.upsell,
  FORBIDDEN: "You can't comment in this workspace.",
  NOT_FOUND: COMMENT_COPY.notSynced,
  SIGNED_OUT: 'Sign in to use comments.',
};

/** Text under the composer after a failed send. */
export function sendErrorText(code: CollabErrorCode): string {
  return COMMENT_ERRORS[code] ?? COMMENT_COPY.sendError;
}

/** Errors a retry can fix (shows "Try again" on the list error box). */
export function listErrorRetryable(code: CollabErrorCode): boolean {
  return code === 'OFFLINE' || code === 'ERROR' || code === 'RATE_LIMITED';
}

export function listErrorText(code: CollabErrorCode): string {
  if (code === 'OFFLINE') return COMMENT_COPY.offline;
  if (code === 'NOT_FOUND') return COMMENT_COPY.notSynced;
  return COMMENT_COPY.loadError;
}

// ─────────────────────────────────────────────────────────
// Time
// ─────────────────────────────────────────────────────────

export function relativeShort(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return d === 1 ? 'yesterday' : `${d} days ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function absoluteShort(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  return new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ─────────────────────────────────────────────────────────
// Mentions: the body stores <@userId>; the composer shows @Name
// ─────────────────────────────────────────────────────────

const TOKEN_RE = /<@([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})>/g;

export type BodySegment = { kind: 'text'; text: string } | { kind: 'mention'; id: string };

/** Splits a stored body into text and mention tokens. */
export function splitMentions(body: string): BodySegment[] {
  const out: BodySegment[] = [];
  let last = 0;
  for (const m of body.matchAll(TOKEN_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ kind: 'text', text: body.slice(last, at) });
    out.push({ kind: 'mention', id: m[1]!.toLowerCase() });
    last = at + m[0].length;
  }
  if (last < body.length) out.push({ kind: 'text', text: body.slice(last) });
  return out;
}

/** "@Name" for a mention token; "@unknown" when the server did not resolve it. */
export function mentionLabel(id: string, mentions: readonly CollabUser[]): string {
  const hit = mentions.find((u) => u.id.toLowerCase() === id);
  return hit ? `@${hit.name}` : COMMENT_COPY.unknownMention;
}

/** The stored body as plain text ("@Name"), for editing in the composer. */
export function bodyToComposer(body: string, mentions: readonly CollabUser[]): { text: string; picks: CollabUser[] } {
  const picks: CollabUser[] = [];
  const text = splitMentions(body)
    .map((s) => {
      if (s.kind === 'text') return s.text;
      const hit = mentions.find((u) => u.id.toLowerCase() === s.id);
      if (hit && !picks.some((p) => p.id === hit.id)) picks.push(hit);
      return mentionLabel(s.id, mentions);
    })
    .join('');
  return { text, picks };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Composer text -> stored body: each picked "@Name" becomes <@id>. Longer names
 * first so "@Ann Lee" is not cut by "@Ann". A name typed by hand without
 * picking stays text.
 */
export function composerToBody(text: string, picks: readonly CollabUser[]): string {
  let out = text;
  for (const p of [...picks].sort((a, b) => b.name.length - a.name.length)) {
    out = out.replace(new RegExp(`@${escapeRe(p.name)}(?![\\p{L}\\p{N}_])`, 'gu'), `<@${p.id}>`);
  }
  return out;
}

/** The "@query" being typed at the caret (at a word start), or null. */
export function activeMention(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1]!)) return null;
  const query = before.slice(at + 1);
  // A name may hold one space ("Ayse Kaya"); a second one ends the mention.
  if (/\n/.test(query) || /\s.*\s/.test(query) || query.length > 40) return null;
  return { start: at, query };
}

export const MENTION_MAX_ROWS = 8;

/** Local prefix filter (words of the name too), max 8 rows. */
export function filterMembers<T extends { name: string }>(members: readonly T[], query: string, max = MENTION_MAX_ROWS): T[] {
  const q = query.trim().toLowerCase();
  const out: T[] = [];
  for (const m of members) {
    const name = m.name.toLowerCase();
    if (!q || name.startsWith(q) || name.split(/\s+/).some((w) => w.startsWith(q))) {
      out.push(m);
      if (out.length >= max) break;
    }
  }
  return out;
}

/** F6-00: the signed-in user is never offered in their own @ list. */
export function excludeSelf<T extends { id: string }>(members: readonly T[], meId: string | null | undefined): readonly T[] {
  if (!meId) return members;
  const me = meId.toLowerCase();
  return members.filter((m) => m.id.toLowerCase() !== me);
}

/** An own post/edit/delete echoes back as a `comments` event within this window. */
export const OWN_ECHO_MS = 5000;

/**
 * F6-00: a `comments` event right after this window's own change is the echo
 * of it, not "N new". Timestamp compare, no timer.
 */
export function isNewFromOthers(now: number, lastOwnAt: number | null): boolean {
  return lastOwnAt === null || now - lastOwnAt > OWN_ECHO_MS;
}

export function insertMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const next = `${text.slice(0, start)}@${name} ${text.slice(caret)}`;
  return { text: next, caret: start + name.length + 2 };
}

// ─────────────────────────────────────────────────────────
// Comment pager (bounded: 4 pages)
// ─────────────────────────────────────────────────────────

export interface CommentPager {
  /** Oldest first (conversation order). */
  items: CommentItem[];
  /** Cursor for the next older page; null = nothing older. */
  nextBefore: string | null;
  pages: number;
  loaded: boolean;
}

export const EMPTY_COMMENTS: CommentPager = { items: [], nextBefore: null, pages: 0, loaded: false };

function byTime(a: { createdAt: string; id: string }, b: { createdAt: string; id: string }): number {
  const d = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  return d !== 0 ? d : a.id < b.id ? -1 : 1;
}

function mergeComments(a: readonly CommentItem[], b: readonly CommentItem[]): CommentItem[] {
  const seen = new Map<string, CommentItem>();
  for (const c of a) seen.set(c.id, c);
  for (const c of b) seen.set(c.id, c);
  return [...seen.values()].sort(byTime);
}

/** The newest page (first load, or a reload after "N new comments"). */
export function firstCommentPage(page: CommentPage): CommentPager {
  return { items: mergeComments([], page.comments), nextBefore: page.nextBefore, pages: 1, loaded: true };
}

/** An older page added at the top. */
export function addOlderComments(p: CommentPager, page: CommentPage): CommentPager {
  return {
    items: mergeComments(p.items, page.comments),
    nextBefore: page.nextBefore,
    pages: p.pages + 1,
    loaded: true,
  };
}

export function upsertComment(p: CommentPager, c: CommentItem): CommentPager {
  return { ...p, items: mergeComments(p.items, [c]) };
}

export function removeComment(p: CommentPager, id: string): CommentPager {
  return { ...p, items: p.items.filter((c) => c.id !== id) };
}

/** Older pages exist and the memory bound allows another. */
export function canLoadOlderComments(p: CommentPager): boolean {
  return p.nextBefore !== null && p.pages < COMMENT_MAX_PAGES;
}

/** Older pages exist but the bound stopped loading them (shows the muted line). */
export function commentsHidden(p: CommentPager): boolean {
  return p.nextBefore !== null && p.pages >= COMMENT_MAX_PAGES;
}

export function counterText(len: number): string | null {
  const shown = Math.floor(COMMENT_MAX_CHARS * 0.9);
  if (len < shown) return null;
  return `${len.toLocaleString('en-US')} / ${COMMENT_MAX_CHARS.toLocaleString('en-US')}`;
}

/** Bodies over 12 lines (or very long) collapse behind "Show more". */
export function isLongBody(body: string): boolean {
  return body.split('\n').length > 12 || body.length > 1200;
}

// ─────────────────────────────────────────────────────────
// Notifications
// ─────────────────────────────────────────────────────────

export interface NotificationPager {
  items: NotificationItem[];
  invites: NotificationPage['invites'];
  nextBefore: string | null;
  pages: number;
  loaded: boolean;
}

export const EMPTY_NOTIFICATIONS: NotificationPager = { items: [], invites: [], nextBefore: null, pages: 0, loaded: false };

export function firstNotificationPage(page: NotificationPage): NotificationPager {
  return { items: page.items, invites: page.invites ?? [], nextBefore: page.nextBefore, pages: 1, loaded: true };
}

export function addNotificationPage(p: NotificationPager, page: NotificationPage): NotificationPager {
  const seen = new Set(p.items.map((i) => i.id));
  return {
    ...p,
    items: [...p.items, ...page.items.filter((i) => !seen.has(i.id))],
    nextBefore: page.nextBefore,
    pages: p.pages + 1,
  };
}

export function markRead(p: NotificationPager, ids: readonly string[] | 'all', at = new Date().toISOString()): NotificationPager {
  return {
    ...p,
    items: p.items.map((i) => (!i.readAt && (ids === 'all' || ids.includes(i.id)) ? { ...i, readAt: at } : i)),
  };
}

export function unreadIn(p: NotificationPager): number {
  return p.items.reduce((n, i) => n + (i.readAt ? 0 : 1), 0);
}

export function canLoadMoreNotifications(p: NotificationPager): boolean {
  return p.nextBefore !== null && p.pages < NOTIFICATION_MAX_PAGES;
}

export function notificationsHidden(p: NotificationPager): boolean {
  return p.nextBefore !== null && p.pages >= NOTIFICATION_MAX_PAGES;
}

const NAME_MAX = 24;
export function shortName(name: string | null | undefined): string {
  if (!name) return COMMENT_COPY.deletedUser;
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX)}…` : name;
}

/** "Ayse mentioned you in "Get users"." */
export function notificationText(n: Pick<NotificationItem, 'kind' | 'actor'> & { excerpt?: string }, itemName: string): string {
  // F6b-00: a published docs page went offline at a plan downgrade (no actor, no comment).
  if (n.kind === 'docs_offline') return `The public page "${n.excerpt || itemName}" is offline because of your plan.`;
  const who = shortName(n.actor?.name);
  return n.kind === 'mention' ? `${who} mentioned you in "${itemName}".` : `${who} commented on "${itemName}".`;
}

export function inviteText(inviter: string | null | undefined, team: string): string {
  return `${shortName(inviter ?? 'Someone')} invited you to join "${team}".`;
}

/** Badge text: hidden at 0, "9+" above 9. */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? '9+' : String(count);
}

export function bellLabel(count: number): string {
  return count > 0 ? `Notifications, ${count} unread` : 'Notifications';
}

// ─────────────────────────────────────────────────────────
// Presence
// ─────────────────────────────────────────────────────────

export interface PresenceUser {
  id: string;
  /** null = the name is not known (members not loaded, or a deleted account). */
  name: string | null;
}

export function presenceUsers(ids: readonly string[], members: readonly CollabUser[] | undefined): PresenceUser[] {
  const byId = new Map((members ?? []).map((m) => [m.id.toLowerCase(), m.name]));
  return ids.slice(0, PRESENCE_MAX_USERS).map((id) => ({ id, name: byId.get(id.toLowerCase()) ?? null }));
}

export function displayName(u: PresenceUser): string {
  return u.name ?? COMMENT_COPY.deletedUser;
}

export function initialOf(name: string | null): string {
  const t = (name ?? '').trim();
  return t ? [...t][0]!.toUpperCase() : '';
}

/** "Ayse and Mehmet are viewing this request." Folder rows say "folder". */
export function presenceSentence(users: readonly PresenceUser[], what: 'request' | 'folder', canEdit: boolean): string {
  const names = users.map(displayName);
  let who: string;
  let verb = 'is';
  if (names.length === 1) who = names[0]!;
  else if (names.length === 2) {
    who = `${names[0]} and ${names[1]}`;
    verb = 'are';
  } else {
    const rest = names.length - 2;
    who = `${names[0]}, ${names[1]} and ${rest} other${rest === 1 ? '' : 's'}`;
    verb = 'are';
  }
  const base = `${who} ${verb} viewing this ${what}.`;
  return canEdit && what === 'request' ? `${base} Edits sync when you save.` : base;
}

/** Avatars shown (max 3) and the "+N" remainder. */
export function avatarSplit<T>(users: readonly T[], max = 3): { shown: T[]; more: number } {
  return { shown: users.slice(0, max), more: Math.max(0, users.length - max) };
}

/**
 * Delete stays available to the author and an OWNER when writing is locked
 * (plan without comments, plan read-only): only offline blocks it. Edit and the
 * composer are the locked parts.
 */
export function canDeleteComment(opts: {
  authorId: string | null | undefined;
  meId: string | null | undefined;
  role: string | null | undefined;
  offline: boolean;
}): boolean {
  if (opts.offline) return false;
  return (!!opts.meId && opts.authorId === opts.meId) || opts.role === 'OWNER';
}
