import { describe, expect, it } from 'vitest';

import type { CommentItem, NotificationItem } from '@/lib/collab-types';
import {
  EMPTY_COMMENTS,
  EMPTY_NOTIFICATIONS,
  activeMention,
  addNotificationPage,
  addOlderComments,
  OWN_ECHO_MS,
  avatarSplit,
  excludeSelf,
  isNewFromOthers,
  badgeText,
  bellLabel,
  bodyToComposer,
  canDeleteComment,
  canLoadMoreNotifications,
  canLoadOlderComments,
  commentsHidden,
  composerToBody,
  counterText,
  filterMembers,
  firstCommentPage,
  firstNotificationPage,
  insertMention,
  isLongBody,
  markRead,
  mentionLabel,
  notificationText,
  presenceSentence,
  presenceUsers,
  removeComment,
  sendErrorText,
  splitMentions,
  unreadIn,
  upsertComment,
} from './collab';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

const comment = (n: number, extra: Partial<CommentItem> = {}): CommentItem => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  author: { id: U1, name: 'Ayse' },
  body: `c${n}`,
  mentions: [],
  createdAt: new Date(2026, 0, 1, 0, n).toISOString(),
  editedAt: null,
  ...extra,
});

describe('mentions', () => {
  it('splits a stored body and labels unknown ids', () => {
    const segs = splitMentions(`hi <@${U1}> and <@${U2}>!`);
    expect(segs.map((s) => s.kind)).toEqual(['text', 'mention', 'text', 'mention', 'text']);
    expect(mentionLabel(U1, [{ id: U1, name: 'Ayse' }])).toBe('@Ayse');
    expect(mentionLabel(U2, [{ id: U1, name: 'Ayse' }])).toBe('@unknown');
  });

  it('round-trips composer text, longest name first', () => {
    const picks = [
      { id: U1, name: 'Ann' },
      { id: U2, name: 'Ann Lee' },
    ];
    expect(composerToBody('@Ann Lee and @Ann, @Anna', picks)).toBe(`<@${U2}> and <@${U1}>, @Anna`);
    const back = bodyToComposer(`x <@${U1}>`, [picks[0]!]);
    expect(back).toEqual({ text: 'x @Ann', picks: [picks[0]] });
  });

  it('finds the @query at a word start only', () => {
    expect(activeMention('hello @Ay', 9)).toEqual({ start: 6, query: 'Ay' });
    expect(activeMention('a@b', 3)).toBeNull();
    expect(activeMention('@x y', 4)).toEqual({ start: 0, query: 'x y' });
    expect(activeMention('@x y z', 6)).toBeNull();
    expect(activeMention('no at', 5)).toBeNull();
  });

  it('filters locally, max 8, matching any word of the name', () => {
    const members = Array.from({ length: 12 }, (_, i) => ({ name: `Ayse ${i}` }));
    expect(filterMembers(members, 'ay')).toHaveLength(8);
    expect(filterMembers([{ name: 'Mehmet Kaya' }], 'ka')).toHaveLength(1);
    expect(filterMembers(members, 'zzz')).toEqual([]);
  });

  it('inserts "@Name " and moves the caret after it', () => {
    expect(insertMention('hi @Ay', 3, 6, 'Ayse')).toEqual({ text: 'hi @Ayse ', caret: 9 });
  });
});

describe('comment pager', () => {
  it('orders oldest first and bounds at 4 pages', () => {
    let p = firstCommentPage({ comments: [comment(3), comment(2)], nextBefore: '1.x' });
    expect(p.items.map((c) => c.body)).toEqual(['c2', 'c3']);
    p = addOlderComments(p, { comments: [comment(1)], nextBefore: '0.x' });
    expect(p.items.map((c) => c.body)).toEqual(['c1', 'c2', 'c3']);
    expect(canLoadOlderComments(p)).toBe(true);
    p = addOlderComments(p, { comments: [comment(0)], nextBefore: 'a' });
    p = addOlderComments(p, { comments: [comment(-1)], nextBefore: 'b' });
    expect(p.pages).toBe(4);
    expect(canLoadOlderComments(p)).toBe(false);
    expect(commentsHidden(p)).toBe(true);
    expect(commentsHidden({ ...p, nextBefore: null })).toBe(false);
  });

  it('dedupes, upserts an edit and removes a deletion', () => {
    let p = firstCommentPage({ comments: [comment(1)], nextBefore: null });
    p = addOlderComments(p, { comments: [comment(1)], nextBefore: null });
    expect(p.items).toHaveLength(1);
    p = upsertComment(p, comment(1, { body: 'edited', editedAt: '2026-01-02T00:00:00.000Z' }));
    expect(p.items[0]!.body).toBe('edited');
    p = upsertComment(p, comment(2));
    expect(p.items).toHaveLength(2);
    expect(removeComment(p, comment(1).id).items).toHaveLength(1);
    expect(EMPTY_COMMENTS.loaded).toBe(false);
  });

  it('counter shows from 90% of the limit; long bodies collapse', () => {
    expect(counterText(100)).toBeNull();
    expect(counterText(3950)).toBe('3,950 / 4,000');
    expect(isLongBody('a\n'.repeat(13))).toBe(true);
    expect(isLongBody('short')).toBe(false);
  });

  it('turns a server code into the text under the composer', () => {
    expect(sendErrorText('RATE_LIMITED')).toMatch(/too fast/);
    expect(sendErrorText('ERROR')).toBe("Couldn't send your comment. Try again.");
  });
});

const note = (id: string, readAt: string | null = null): NotificationItem => ({
  id,
  kind: 'mention',
  actor: { id: U1, name: 'Ayse' },
  workspace: { id: U2, name: 'Team' },
  table: 'request',
  rowId: U1,
  commentId: U2,
  excerpt: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  readAt,
});

describe('notifications', () => {
  it('pages, dedupes, bounds at 3 pages, marks read', () => {
    let p = firstNotificationPage({ items: [note('3'), note('2')], invites: [], nextBefore: '2' });
    p = addNotificationPage(p, { items: [note('2'), note('1')], invites: [], nextBefore: '1' });
    expect(p.items.map((n) => n.id)).toEqual(['3', '2', '1']);
    expect(canLoadMoreNotifications(p)).toBe(true);
    p = addNotificationPage(p, { items: [], invites: [], nextBefore: '0' });
    expect(canLoadMoreNotifications(p)).toBe(false);
    expect(unreadIn(p)).toBe(3);
    expect(unreadIn(markRead(p, ['3']))).toBe(2);
    expect(unreadIn(markRead(p, 'all'))).toBe(0);
    expect(EMPTY_NOTIFICATIONS.items).toEqual([]);
  });

  it('writes the row text, with deleted users and long names', () => {
    expect(notificationText({ kind: 'mention', actor: { id: U1, name: 'Ayse' } }, 'Get users')).toBe('Ayse mentioned you in "Get users".');
    expect(notificationText({ kind: 'comment', actor: null }, 'X')).toBe('Deleted user commented on "X".');
    expect(notificationText({ kind: 'comment', actor: { id: U1, name: 'A'.repeat(40) } }, 'X')).toContain(`${'A'.repeat(24)}…`);
  });

  it('badge hides at 0, caps at 9+, and the bell label carries the count', () => {
    expect([badgeText(0), badgeText(3), badgeText(10)]).toEqual([null, '3', '9+']);
    expect(bellLabel(0)).toBe('Notifications');
    expect(bellLabel(3)).toBe('Notifications, 3 unread');
  });
});

describe('presence copy', () => {
  const members = [
    { id: U1, name: 'Ayse' },
    { id: U2, name: 'Mehmet' },
  ];
  it('writes the sentence for 1, 2 and many viewers, with the edit warning for editors', () => {
    const one = presenceUsers([U1], members);
    expect(presenceSentence(one, 'request', false)).toBe('Ayse is viewing this request.');
    expect(presenceSentence(presenceUsers([U1, U2], members), 'request', true)).toBe(
      'Ayse and Mehmet are viewing this request. Edits sync when you save.',
    );
    const many = presenceUsers([U1, U2, 'x', 'y'], members);
    expect(presenceSentence(many, 'folder', true)).toBe('Ayse, Mehmet and 2 others are viewing this folder.');
  });

  it('names an unknown user "Deleted user" and splits avatars at 3', () => {
    expect(presenceSentence(presenceUsers(['zzz'], members), 'request', false)).toBe('Deleted user is viewing this request.');
    expect(avatarSplit([1, 2, 3, 4, 5])).toEqual({ shown: [1, 2, 3], more: 2 });
  });
});

describe('canDeleteComment', () => {
  it('lets the author and an OWNER delete even when writing is locked, never offline', () => {
    expect(canDeleteComment({ authorId: U1, meId: U1, role: 'VIEWER', offline: false })).toBe(true);
    expect(canDeleteComment({ authorId: U2, meId: U1, role: 'OWNER', offline: false })).toBe(true);
    expect(canDeleteComment({ authorId: U2, meId: U1, role: 'EDITOR', offline: false })).toBe(false);
    expect(canDeleteComment({ authorId: null, meId: U1, role: 'EDITOR', offline: false })).toBe(false);
    expect(canDeleteComment({ authorId: U1, meId: U1, role: 'OWNER', offline: true })).toBe(false);
  });
});

describe('F6-00 phase 5 lows', () => {
  it('excludeSelf drops only the signed-in user (case-insensitive id)', () => {
    const m = [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Me' }, { id: 'bbbbbbbb-0000-4000-8000-000000000002', name: 'Ayse' }];
    expect(excludeSelf(m, 'AAAAAAAA-0000-4000-8000-000000000001').map((x) => x.name)).toEqual(['Ayse']);
    expect(excludeSelf(m, null)).toBe(m);
  });
  it('an event right after our own change is an echo, later ones count', () => {
    expect(isNewFromOthers(1000, null)).toBe(true);
    expect(isNewFromOthers(1000 + OWN_ECHO_MS, 1000)).toBe(false);
    expect(isNewFromOthers(1000 + OWN_ECHO_MS + 1, 1000)).toBe(true);
  });
});
