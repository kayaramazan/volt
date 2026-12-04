// F5 unit tests (no database): mention parsing, excerpts, plan flag, and the
// SSE stream bookkeeping (ref-counted subjects, presence, targeted notify).
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PLANS, SseEvent, PRESENCE_MAX_ENTRIES, type SseEvent as Ev } from '@volt/shared';

import { extractMentionIds, renderExcerpt } from '../src/collab/mentions';
import { SyncStreamService } from '../src/sync/sync-stream.service';

const W = randomUUID();

function open(svc: SyncStreamService, ws: string, user: string, collab = true) {
  const events: Ev[] = [];
  const sub = svc.subscribe(ws, user, { collab }).subscribe((e) => events.push(e));
  const hello = events.find((e) => e.type === 'hello') as Extract<Ev, { type: 'hello' }> | undefined;
  return { events, sub, hello };
}

describe('mentions', () => {
  const a = randomUUID();
  const b = randomUUID();
  it('extracts distinct ids in order, lower-cased', () => {
    expect(extractMentionIds(`hi <@${a}> and <@${b.toUpperCase()}> and <@${a}>`)).toEqual([a, b]);
  });
  it('trims to 10 and ignores malformed tokens', () => {
    const ids = Array.from({ length: 14 }, () => randomUUID());
    expect(extractMentionIds(ids.map((i) => `<@${i}>`).join(' '))).toEqual(ids.slice(0, 10));
    expect(extractMentionIds('<@not-a-uuid> <@>')).toEqual([]);
  });
  it('renders names, unknown ids and a 140 char excerpt', () => {
    const names = new Map([[a, 'Ann']]);
    expect(renderExcerpt(`yo <@${a}> <@${b}>`, names)).toBe('yo @Ann @unknown');
    const long = renderExcerpt('x'.repeat(500), names);
    expect(long).toHaveLength(140);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('plan flag', () => {
  it('only BUSINESS has collaboration', () => {
    expect(Object.entries(PLANS).filter(([, p]) => p.collaboration).map(([k]) => k)).toEqual(['BUSINESS']);
  });
  it('new SSE events parse through the shared union', () => {
    const id = randomUUID();
    for (const e of [
      { type: 'hello', connectionId: id },
      { type: 'presence:snapshot', entries: [{ connectionId: id, userId: id, rowId: null }] },
      { type: 'presence', workspaceId: id, connectionId: id, userId: id, rowId: id, gone: true },
      { type: 'comments', workspaceId: id, table: 'request', rowId: id },
      { type: 'notify' },
    ]) expect(SseEvent.safeParse(e).success).toBe(true);
  });
});

describe('SyncStreamService F5', () => {
  it('deletes the workspace Subject and bookkeeping after the last stream closes', () => {
    const svc = new SyncStreamService();
    const a = open(svc, W, randomUUID());
    const b = open(svc, W, randomUUID());
    expect(svc.stats).toMatchObject({ workspaces: 1, userConnections: 2, presence: 2 });
    a.sub.unsubscribe();
    expect(svc.stats.workspaces).toBe(1);
    b.sub.unsubscribe();
    expect(svc.stats).toEqual({ workspaces: 0, userConnections: 0, presence: 0, presenceWorkspaces: 0 });
  });

  it('emits hello first, then a snapshot only for collab workspaces', () => {
    const svc = new SyncStreamService();
    const on = open(svc, W, randomUUID());
    expect(on.events.map((e) => e.type)).toEqual(['hello', 'presence:snapshot']);
    const off = open(svc, randomUUID(), randomUUID(), false);
    expect(off.events.map((e) => e.type)).toEqual(['hello']);
    expect(svc.stats.presence).toBe(1);
    on.sub.unsubscribe();
    off.sub.unsubscribe();
  });

  it('a legacy subscribe(workspaceId) has no hello and no presence', () => {
    const svc = new SyncStreamService();
    const events: Ev[] = [];
    const sub = svc.subscribe(W).subscribe((e) => events.push(e));
    expect(events).toEqual([]);
    svc.broadcastChange(W, 5n);
    expect(events.map((e) => e.type)).toEqual(['change']);
    sub.unsubscribe();
    expect(svc.stats.workspaces).toBe(0);
  });

  it('presence: announce, snapshot for late joiners, gone on close, other users cannot set', () => {
    const svc = new SyncStreamService();
    const ua = randomUUID();
    const ub = randomUUID();
    const row = randomUUID();
    const a = open(svc, W, ua);
    const b = open(svc, W, ub);
    expect(svc.setPresence(W, a.hello!.connectionId, ua, row)).toBe(true);
    expect(svc.setPresence(W, a.hello!.connectionId, ub, row)).toBe(false);
    expect(svc.setPresence(W, randomUUID(), ua, row)).toBe(false);
    expect(b.events.find((e) => e.type === 'presence')).toMatchObject({ connectionId: a.hello!.connectionId, userId: ua, rowId: row });
    const late = open(svc, W, randomUUID());
    const snap = late.events.find((e) => e.type === 'presence:snapshot') as Extract<Ev, { type: 'presence:snapshot' }>;
    expect(snap.entries).toContainEqual({ connectionId: a.hello!.connectionId, userId: ua, rowId: row });
    a.sub.unsubscribe();
    expect(b.events.at(-1)).toMatchObject({ type: 'presence', connectionId: a.hello!.connectionId, gone: true, rowId: null });
    expect(svc.hasConnection(W, a.hello!.connectionId, ua)).toBe(false);
    b.sub.unsubscribe();
    late.sub.unsubscribe();
    expect(svc.stats.presence).toBe(0);
  });

  it('caps presence entries per workspace', () => {
    const svc = new SyncStreamService();
    const subs = Array.from({ length: PRESENCE_MAX_ENTRIES + 3 }, () => open(svc, W, randomUUID()));
    expect(svc.stats.presence).toBe(PRESENCE_MAX_ENTRIES);
    subs.forEach((s) => s.sub.unsubscribe());
    expect(svc.stats).toEqual({ workspaces: 0, userConnections: 0, presence: 0, presenceWorkspaces: 0 });
  });

  it('notify reaches only the recipient (once per open stream); comments carry ids only', () => {
    const svc = new SyncStreamService();
    const ua = randomUUID();
    const ub = randomUUID();
    const a1 = open(svc, W, ua);
    const a2 = open(svc, randomUUID(), ua);
    const b = open(svc, W, ub);
    svc.notifyUsers([ua]);
    expect(a1.events.filter((e) => e.type === 'notify')).toHaveLength(1);
    expect(a2.events.filter((e) => e.type === 'notify')).toHaveLength(1);
    expect(b.events.filter((e) => e.type === 'notify')).toHaveLength(0);
    const row = randomUUID();
    svc.broadcastComments(W, 'request', row);
    expect(b.events.at(-1)).toEqual({ type: 'comments', workspaceId: W, table: 'request', rowId: row });
    [a1, a2, b].forEach((s) => s.sub.unsubscribe());
  });

  it('onModuleDestroy completes streams and clears everything', () => {
    const svc = new SyncStreamService();
    let done = false;
    svc.subscribe(W, randomUUID(), { collab: true }).subscribe({ complete: () => (done = true) });
    svc.onModuleDestroy();
    expect(done).toBe(true);
    expect(svc.stats).toEqual({ workspaces: 0, userConnections: 0, presence: 0, presenceWorkspaces: 0 });
  });
});
