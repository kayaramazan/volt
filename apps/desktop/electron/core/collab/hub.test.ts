import { beforeEach, describe, expect, it } from 'vitest';

import type { CollabEvent } from '../../../src/lib/collab-types';
import { MAX_PRESENCE_ENTRIES, createCollabHub, type PresencePost, type UnreadFetch } from './hub';

const WS = '11111111-1111-4111-8111-111111111111';
const WS2 = '22222222-2222-4222-8222-222222222222';
const ROW_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ROW_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ME = 'me';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(v: T): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

let events: CollabEvent[];
let unreadCalls: Deferred<UnreadFetch>[];
let posts: Array<{ ws: string; conn: string; row: string | null; d: Deferred<PresencePost> }>;
let hub: ReturnType<typeof createCollabHub>;

beforeEach(() => {
  events = [];
  unreadCalls = [];
  posts = [];
  hub = createCollabHub({
    fetchUnread: () => {
      const d = deferred<UnreadFetch>();
      unreadCalls.push(d);
      return d.promise;
    },
    postPresence: (ws, conn, row) => {
      const d = deferred<PresencePost>();
      posts.push({ ws, conn, row, d });
      return d.promise;
    },
    emit: (e) => events.push(e),
    me: () => ME,
  });
});

async function settleUnread(count: number) {
  unreadCalls.shift()!.resolve({ ok: true, count });
  await tick();
}
async function settlePost(res: PresencePost = 'ok') {
  posts.shift()!.d.resolve(res);
  await tick();
}
const kinds = () => events.map((e) => e.type);

describe('unread count', () => {
  it('fetches once after the first workspace list, not before', async () => {
    hub.handleEvent(WS, { type: 'notify' });
    expect(unreadCalls).toHaveLength(0);
    hub.setFlags([WS], [WS]);
    hub.setFlags([WS], [WS]);
    expect(unreadCalls).toHaveLength(1);
    await settleUnread(3);
    expect(events).toContainEqual({ type: 'collab:unread', count: 3, available: true });
  });

  it('collapses a burst of notify events into one fetch plus one more', async () => {
    hub.setFlags([], []);
    await settleUnread(0);
    for (let i = 0; i < 5; i++) hub.handleEvent(WS, { type: 'notify' });
    expect(unreadCalls).toHaveLength(1);
    hub.handleEvent(WS2, { type: 'notify' }); // arrives while running
    await settleUnread(2);
    expect(unreadCalls).toHaveLength(1); // the one follow-up
    await settleUnread(2);
    expect(unreadCalls).toHaveLength(0);
    expect(events.filter((e) => e.type === 'collab:unread' && e.count === 2)).toHaveLength(1); // only changes are sent
  });

  it('holds notify while hidden: nothing rendered, one fetch and one batch on show', async () => {
    hub.setFlags([], []);
    await settleUnread(0);
    events.length = 0;
    hub.setVisible(false);
    hub.handleEvent(WS, { type: 'notify' });
    hub.handleEvent(WS2, { type: 'notify' });
    expect(unreadCalls).toHaveLength(0);
    hub.setVisible(true);
    expect(unreadCalls).toHaveLength(1);
    await settleUnread(4);
    expect(events).toEqual([{ type: 'collab:unread', count: 4, available: true }]);
  });

  it('a change that lands while hidden is sent once on show', async () => {
    hub.setFlags([], []);
    hub.setVisible(false);
    await settleUnread(7);
    expect(events).toEqual([]);
    hub.setVisible(true);
    expect(events).toEqual([{ type: 'collab:unread', count: 7, available: true }]);
  });

  it('an old server (404) hides the bell and never retries', async () => {
    hub.setFlags([], []);
    unreadCalls.shift()!.resolve({ ok: false, unsupported: true });
    await tick();
    expect(hub.state().available).toBe(false);
    hub.handleEvent(WS, { type: 'notify' });
    expect(unreadCalls).toHaveLength(1); // a later notify may retry; no timer does
  });

  it('a fetch finishing after reset is ignored', async () => {
    hub.setFlags([], []);
    hub.reset();
    await settleUnread(9);
    expect(hub.state()).toEqual({ collab: [], gated: [], available: false, unread: 0 });
  });
});

describe('presence announce', () => {
  async function connect(ws = WS) {
    hub.setFlags([ws], [ws]);
    await settleUnread(0);
    hub.handleEvent(ws, { type: 'hello', connectionId: 'c1' });
  }

  it('announces on tab change, on hello, null on hide, again on show', async () => {
    hub.setFlags([WS], [WS]);
    await settleUnread(0);
    hub.setView(WS, ROW_A, [ROW_A]); // no connection yet
    expect(posts).toHaveLength(0);
    hub.handleEvent(WS, { type: 'hello', connectionId: 'c1' });
    expect(posts.map((p) => p.row)).toEqual([ROW_A]);
    await settlePost();

    hub.setView(WS, ROW_B, [ROW_B]);
    expect(posts.map((p) => p.row)).toEqual([ROW_B]);
    await settlePost();

    hub.setVisible(false);
    expect(posts.map((p) => p.row)).toEqual([null]);
    await settlePost();
    hub.setVisible(true);
    expect(posts.map((p) => p.row)).toEqual([ROW_B]);
    await settlePost();
    expect(hub.peek().sent.get(WS)).toBe(ROW_B);
  });

  it('suspend sends null and resume the current row', async () => {
    await connect();
    hub.setView(WS, ROW_A, [ROW_A]);
    await settlePost();
    hub.setAsleep(true);
    expect(posts.map((p) => p.row)).toEqual([null]);
    await settlePost();
    hub.setAsleep(false);
    expect(posts.map((p) => p.row)).toEqual([ROW_A]);
  });

  it('keeps one request in flight and a newer tab replaces the queued one', async () => {
    await connect();
    hub.setView(WS, ROW_A, []);
    hub.setView(WS, ROW_B, []);
    hub.setView(WS, ROW_A, []);
    hub.setView(WS, ROW_B, []);
    expect(posts).toHaveLength(1); // only the first is running
    expect(posts[0]!.row).toBe(ROW_A);
    await settlePost();
    expect(posts.map((p) => p.row)).toEqual([ROW_B]); // the latest only
    await settlePost();
    expect(posts).toHaveLength(0);
  });

  it('does not repeat an unchanged value and stays quiet when nothing was announced', async () => {
    await connect();
    hub.setView(WS, null, []);
    expect(posts).toHaveLength(0);
    hub.setView(WS, ROW_A, []);
    await settlePost();
    hub.setView(WS, ROW_A, []);
    expect(posts).toHaveLength(0);
  });

  it('switching workspace clears the old one and announces the new one', async () => {
    hub.setFlags([WS, WS2], [WS, WS2]);
    await settleUnread(0);
    hub.handleEvent(WS, { type: 'hello', connectionId: 'c1' });
    hub.handleEvent(WS2, { type: 'hello', connectionId: 'c2' });
    hub.setView(WS, ROW_A, []);
    await settlePost();
    hub.setView(WS2, ROW_B, []);
    const first = posts.shift()!;
    first.d.resolve('ok');
    await tick();
    const rest = posts.map((p) => `${p.ws}:${p.row}`);
    expect([`${first.ws}:${first.row}`, ...rest].sort()).toEqual([`${WS}:null`, `${WS2}:${ROW_B}`].sort());
  });

  it('PRESENCE_UNKNOWN drops the connection until the next hello', async () => {
    await connect();
    hub.setView(WS, ROW_A, []);
    await settlePost('unknown');
    expect(hub.peek().connections.has(WS)).toBe(false);
    hub.setView(WS, ROW_B, []);
    expect(posts).toHaveLength(0);
    hub.handleEvent(WS, { type: 'hello', connectionId: 'c2' });
    expect(posts.map((p) => [p.conn, p.row])).toEqual([['c2', ROW_B]]);
  });

  it('sends nothing for a workspace without the collab flag', async () => {
    hub.setFlags([], [WS]);
    await settleUnread(0);
    hub.handleEvent(WS, { type: 'hello', connectionId: 'c1' });
    hub.handleEvent(WS, { type: 'presence:snapshot', entries: [{ connectionId: 'x', userId: 'u', rowId: ROW_A }] });
    hub.setView(WS, ROW_A, [ROW_A]);
    expect(posts).toHaveLength(0); // stored, never announced
  });

  it('a hello that beats the first workspace list is announced once the flag arrives', async () => {
    hub.handleEvent(WS, { type: 'hello', connectionId: 'c1' });
    hub.handleEvent(WS, { type: 'presence:snapshot', entries: [{ connectionId: 'x', userId: 'u', rowId: ROW_A }] });
    hub.setView(WS, ROW_A, [ROW_A]);
    expect(posts).toHaveLength(0);
    hub.setFlags([WS], [WS]);
    await settleUnread(0);
    expect(posts.map((p) => [p.conn, p.row])).toEqual([['c1', ROW_A]]);
    expect(hub.peek().presenceSizes.get(WS)).toBe(1);
  });
});

describe('presence to the renderer', () => {
  async function ready() {
    hub.setFlags([WS], [WS]);
    await settleUnread(0);
    hub.handleEvent(WS, { type: 'hello', connectionId: 'mine' });
    hub.setView(WS, ROW_A, [ROW_A]);
    await settlePost();
    events.length = 0;
  }
  const presenceEvents = () => events.filter((e) => e.type === 'collab:presence');

  it('applies snapshot, delta and gone; hides my own user; dedupes users', async () => {
    await ready();
    hub.handleEvent(WS, {
      type: 'presence:snapshot',
      entries: [
        { connectionId: 'a', userId: 'ayse', rowId: ROW_A },
        { connectionId: 'a2', userId: 'ayse', rowId: ROW_A },
        { connectionId: 'm2', userId: ME, rowId: ROW_A },
        { connectionId: 'z', userId: 'zed', rowId: ROW_B },
      ],
    });
    expect(presenceEvents().at(-1)).toEqual({ type: 'collab:presence', workspaceId: WS, byRow: { [ROW_A]: ['ayse'] } });
    hub.handleEvent(WS, { type: 'presence', connectionId: 'z', userId: 'zed', rowId: ROW_A });
    expect(presenceEvents().at(-1)).toMatchObject({ byRow: { [ROW_A]: ['ayse', 'zed'] } });
    hub.handleEvent(WS, { type: 'presence', connectionId: 'a', userId: 'ayse', rowId: null, gone: true });
    hub.handleEvent(WS, { type: 'gone', connectionId: 'a2' });
    expect(presenceEvents().at(-1)).toMatchObject({ byRow: { [ROW_A]: ['zed'] } });
  });

  it('sends nothing while hidden and one snapshot on show', async () => {
    await ready();
    hub.setVisible(false);
    await settlePost(); // null announce
    events.length = 0;
    hub.handleEvent(WS, { type: 'presence', connectionId: 'a', userId: 'ayse', rowId: ROW_A });
    hub.handleEvent(WS, { type: 'presence', connectionId: 'b', userId: 'bora', rowId: ROW_A });
    expect(events).toEqual([]);
    hub.setVisible(true);
    expect(presenceEvents()).toEqual([{ type: 'collab:presence', workspaceId: WS, byRow: { [ROW_A]: ['ayse', 'bora'] } }]);
  });

  it('does not re-send an unchanged result', async () => {
    await ready();
    hub.handleEvent(WS, { type: 'presence', connectionId: 'a', userId: 'ayse', rowId: ROW_A });
    hub.handleEvent(WS, { type: 'presence', connectionId: 'a', userId: 'ayse', rowId: ROW_A });
    expect(presenceEvents()).toHaveLength(1);
  });

  it('keeps at most 200 entries per workspace', async () => {
    await ready();
    const entries = Array.from({ length: 300 }, (_, i) => ({ connectionId: `c${i}`, userId: `u${i}`, rowId: ROW_A }));
    hub.handleEvent(WS, { type: 'presence:snapshot', entries });
    expect(hub.peek().presenceSizes.get(WS)).toBe(MAX_PRESENCE_ENTRIES);
    hub.handleEvent(WS, { type: 'presence', connectionId: 'extra', userId: 'x', rowId: ROW_A });
    expect(hub.peek().presenceSizes.get(WS)).toBe(MAX_PRESENCE_ENTRIES);
  });

  it('a closed stream clears its connection and presence', async () => {
    await ready();
    hub.handleEvent(WS, { type: 'presence', connectionId: 'a', userId: 'ayse', rowId: ROW_A });
    hub.workspaceGone(WS);
    expect(hub.peek().connections.size).toBe(0);
    expect(hub.peek().presenceSizes.size).toBe(0);
    expect(presenceEvents().at(-1)).toMatchObject({ byRow: { [ROW_A]: [] } });
  });
});

describe('comments event', () => {
  const target = { workspaceId: WS, table: 'request' as const, rowId: ROW_A };
  async function ready() {
    hub.setFlags([WS], [WS]);
    await settleUnread(0);
    events.length = 0;
  }

  it('is forwarded only for the open row while visible, otherwise dropped', async () => {
    await ready();
    hub.handleEvent(WS, { type: 'comments', table: 'request', rowId: ROW_A });
    expect(events).toEqual([]); // no panel
    hub.setPanel(target);
    hub.handleEvent(WS, { type: 'comments', table: 'request', rowId: ROW_B });
    hub.handleEvent(WS, { type: 'comments', table: 'collection', rowId: ROW_A });
    hub.handleEvent(WS2, { type: 'comments', table: 'request', rowId: ROW_A });
    expect(events).toEqual([]);
    hub.handleEvent(WS, { type: 'comments', table: 'request', rowId: ROW_A });
    expect(kinds()).toEqual(['collab:comments']);
    hub.setVisible(false);
    events.length = 0;
    hub.handleEvent(WS, { type: 'comments', table: 'request', rowId: ROW_A });
    expect(events).toEqual([]);
  });
});

describe('flags and reset', () => {
  it('emits flags only when they change and clears state of workspaces that lost the flag', async () => {
    hub.setFlags([WS], [WS]);
    await settleUnread(0);
    hub.handleEvent(WS, { type: 'hello', connectionId: 'c1' });
    expect(events.filter((e) => e.type === 'collab:flags')).toHaveLength(1);
    hub.setFlags([WS], [WS]);
    expect(events.filter((e) => e.type === 'collab:flags')).toHaveLength(1);
    hub.setFlags([], [WS]);
    expect(events.filter((e) => e.type === 'collab:flags')).toHaveLength(2);
    expect(hub.peek().connections.size).toBe(1); // still known: the flag may come back
    hub.setFlags([], []);
    expect(hub.peek().connections.size).toBe(0); // workspace left the list
  });

  it('reset leaves nothing running and tells the renderer once', async () => {
    hub.setFlags([WS], [WS]);
    await settleUnread(5);
    hub.handleEvent(WS, { type: 'hello', connectionId: 'c1' });
    hub.setView(WS, ROW_A, [ROW_A]);
    hub.reset();
    const p = hub.peek();
    expect([p.flags.length, p.connections.size, p.presenceSizes.size, p.sent.size, p.queued, p.unread]).toEqual([0, 0, 0, 0, 0, 0]);
    expect(events.slice(-2)).toEqual([
      { type: 'collab:flags', collab: [], gated: [] },
      { type: 'collab:unread', count: 0, available: false },
    ]);
    hub.handleEvent(WS, { type: 'notify' });
    expect(unreadCalls).toHaveLength(0);
  });
});

describe('gated workspaces', () => {
  it('reports team workspaces whose plan lacks collaboration, and emits when they change', async () => {
    hub.setFlags([], [WS, WS2], [WS2]);
    await settleUnread(0);
    expect(hub.state().gated).toEqual([WS2]);
    expect(events).toContainEqual({ type: 'collab:flags', collab: [], gated: [WS2] });
    events.length = 0;
    hub.setFlags([], [WS, WS2], [WS2]);
    expect(events.filter((e) => e.type === 'collab:flags')).toHaveLength(0);
    hub.setFlags([WS2], [WS, WS2], []);
    expect(events).toContainEqual({ type: 'collab:flags', collab: [WS2], gated: [] });
  });
});
