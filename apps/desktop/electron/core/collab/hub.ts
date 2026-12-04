// F5-02/F5-03 main-process state of collaboration (docs/decisions/F5.md).
//
// What lives here, all bounded and timer-free:
//   - the `collab` flag per workspace (a Set of ids, from the workspace list);
//   - the unread count: ONE integer, plus two booleans (a fetch is running /
//     a `notify` arrived while the window was hidden). Bursts of `notify`
//     (one per open workspace stream) collapse into one fetch, with one more
//     after it if events arrived meanwhile (the requestAccountRefresh pattern);
//   - presence: per workspace, connectionId -> { userId, rowId } (<= 200
//     entries each, applied always, a map set); the workspace's own
//     connectionId from `hello`; what this window last announced;
//   - the row whose comments dialog is open (so `comments` events for other
//     rows are dropped here).
//
// Rules kept: nothing is sent to the renderer while the window is hidden (one
// batch on show); presence is announced on tab change, on `hello`, as null on
// hide / minimize / suspend and again on show; at most one presence request is
// in flight and a newer value for a workspace replaces the queued one (no
// debounce timer); workspaces without the flag cost nothing (events are
// ignored, nothing is sent); stream close, stopSync and logout clear it all.
//
// No electron import: the app wires `emit`, `fetchUnread` and `postPresence`.

import type { CollabEvent, CollabState, CollabTable } from '../../../src/lib/collab-types';
import { PRESENCE_MAX_USERS } from '../../../src/lib/collab-types';

/** Presence entries kept per workspace (F5.md). */
export const MAX_PRESENCE_ENTRIES = 200;
/** Rows a window may watch at once (the active tab and an open folder). */
const MAX_WATCH = 4;

export type UnreadFetch = { ok: true; count: number } | { ok: false; unsupported?: boolean };
export type PresencePost = 'ok' | 'unknown' | 'error';

export interface CollabHubDeps {
  fetchUnread(): Promise<UnreadFetch>;
  postPresence(workspaceId: string, connectionId: string, rowId: string | null): Promise<PresencePost>;
  emit(event: CollabEvent): void;
  /** Signed-in user id (own connections are not shown as "others"). */
  me(): string | null;
}

interface Entry {
  userId: string;
  rowId: string | null;
}

export function createCollabHub(deps: CollabHubDeps) {
  let visible = true;
  let asleep = false;
  let started = false;
  let flags = new Set<string>();
  let gated = new Set<string>();

  // unread
  let unread = 0;
  let available = false;
  let epoch = 0; // bumped by reset(): a fetch started before it is ignored
  let unreadFetch: Promise<void> | null = null;
  let unreadAgain = false;
  let notifyWhileHidden = false;
  let unreadEmitPending = false;

  // presence
  const connections = new Map<string, string>();
  const presence = new Map<string, Map<string, Entry>>();
  const sent = new Map<string, string | null>();
  const queued = new Map<string, { connectionId: string; rowId: string | null }>();
  let posting = false;
  let view: { workspaceId: string | null; announce: string | null; watch: string[] } = {
    workspaceId: null,
    announce: null,
    watch: [],
  };
  let lastPresenceJson = '';
  let presenceEmitPending = false;

  let panel: { workspaceId: string; table: CollabTable; rowId: string } | null = null;

  // ───────── unread ─────────

  function emitUnread() {
    if (visible) {
      unreadEmitPending = false;
      deps.emit({ type: 'collab:unread', count: unread, available });
    } else {
      unreadEmitPending = true;
    }
  }

  function requestUnread() {
    if (unreadFetch) {
      unreadAgain = true;
      return;
    }
    const mine = epoch;
    unreadFetch = (async () => {
      let res: UnreadFetch;
      try {
        res = await deps.fetchUnread();
      } catch {
        res = { ok: false };
      }
      if (mine !== epoch) return; // signed out meanwhile
      if (res.ok) {
        const changed = res.count !== unread || !available;
        unread = res.count;
        available = true;
        if (changed) emitUnread();
      } else if (res.unsupported) {
        if (available) {
          available = false;
          unread = 0;
          emitUnread();
        }
        unreadAgain = false;
      } else {
        // Offline or failed: try once more on the next show or `notify`.
        notifyWhileHidden = true;
      }
    })().finally(() => {
      if (mine !== epoch) return;
      unreadFetch = null;
      if (unreadAgain) {
        unreadAgain = false;
        requestUnread();
      }
    });
  }

  // ───────── presence ─────────

  function desiredRow(workspaceId: string): string | null {
    return visible && !asleep && view.workspaceId === workspaceId ? view.announce : null;
  }

  function scheduleAnnounce(workspaceId: string) {
    const connectionId = connections.get(workspaceId);
    if (!connectionId || !flags.has(workspaceId)) return;
    const rowId = desiredRow(workspaceId);
    const last = sent.get(workspaceId);
    // Never announced and nothing to say: no request.
    if (last === undefined ? rowId === null : last === rowId) {
      queued.delete(workspaceId);
      return;
    }
    queued.set(workspaceId, { connectionId, rowId });
    void drain();
  }

  async function drain() {
    if (posting) return;
    posting = true;
    try {
      for (;;) {
        const next = queued.entries().next();
        if (next.done) break;
        const [workspaceId, item] = next.value;
        queued.delete(workspaceId);
        let res: PresencePost;
        try {
          res = await deps.postPresence(workspaceId, item.connectionId, item.rowId);
        } catch {
          res = 'error';
        }
        if (connections.get(workspaceId) !== item.connectionId) continue; // reconnected meanwhile
        if (res === 'ok') sent.set(workspaceId, item.rowId);
        else if (res === 'unknown') {
          // The server does not know this connection: ignore until the next hello.
          connections.delete(workspaceId);
          sent.delete(workspaceId);
        }
        // A newer queued value (replaced while posting) is already in `queued`.
      }
    } finally {
      posting = false;
    }
  }

  function byRow(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    const ws = view.workspaceId;
    if (!ws || !flags.has(ws)) return out;
    const entries = presence.get(ws);
    const me = deps.me();
    for (const row of view.watch) {
      const ids: string[] = [];
      if (entries) {
        for (const e of entries.values()) {
          if (e.rowId === row && e.userId !== me && !ids.includes(e.userId)) {
            ids.push(e.userId);
            if (ids.length >= PRESENCE_MAX_USERS) break;
          }
        }
      }
      out[row] = ids;
    }
    return out;
  }

  /** Sends the watched rows to the renderer when they changed; held while hidden. */
  function publishPresence(force = false) {
    const ws = view.workspaceId;
    if (!ws) return;
    const rows = byRow();
    const json = JSON.stringify(rows);
    if (!force && json === lastPresenceJson) return;
    if (!visible) {
      presenceEmitPending = true;
      return;
    }
    lastPresenceJson = json;
    presenceEmitPending = false;
    deps.emit({ type: 'collab:presence', workspaceId: ws, byRow: rows });
  }

  function setEntry(workspaceId: string, connectionId: string, entry: Entry | null) {
    let m = presence.get(workspaceId);
    if (!entry) {
      m?.delete(connectionId);
      return;
    }
    if (!m) presence.set(workspaceId, (m = new Map()));
    if (!m.has(connectionId) && m.size >= MAX_PRESENCE_ENTRIES) return;
    m.set(connectionId, entry);
  }

  // ───────── hub API ─────────

  const api = {
    /** An SSE event of a workspace stream (called by the sync engine). */
    handleEvent(workspaceId: string, evt: Record<string, unknown>) {
      const type = evt.type;
      if (type === 'notify') {
        if (!started) return;
        if (!visible) notifyWhileHidden = true;
        else requestUnread();
        return;
      }
      // hello and presence state are stored even before the flag is known (the
      // first stream events can beat the first workspace list); announcing,
      // forwarding and everything else wait for the flag.
      const stateOnly = type === 'hello' || type === 'presence:snapshot' || type === 'presence' || type === 'gone';
      if (!flags.has(workspaceId) && !stateOnly) return;
      switch (type) {
        case 'hello': {
          if (typeof evt.connectionId !== 'string') return;
          connections.set(workspaceId, evt.connectionId);
          presence.delete(workspaceId);
          sent.delete(workspaceId);
          queued.delete(workspaceId);
          scheduleAnnounce(workspaceId);
          if (workspaceId === view.workspaceId) publishPresence();
          return;
        }
        case 'presence:snapshot': {
          const m = new Map<string, Entry>();
          const entries = Array.isArray(evt.entries) ? (evt.entries as Array<Record<string, unknown>>) : [];
          for (const e of entries) {
            if (m.size >= MAX_PRESENCE_ENTRIES) break;
            if (typeof e.connectionId === 'string' && typeof e.userId === 'string') {
              m.set(e.connectionId, { userId: e.userId, rowId: typeof e.rowId === 'string' ? e.rowId : null });
            }
          }
          presence.set(workspaceId, m);
          if (workspaceId === view.workspaceId) publishPresence();
          return;
        }
        case 'presence':
        case 'gone': {
          if (typeof evt.connectionId !== 'string') return;
          const gone = type === 'gone' || evt.gone === true || typeof evt.rowId !== 'string';
          setEntry(
            workspaceId,
            evt.connectionId,
            gone || typeof evt.userId !== 'string' ? null : { userId: evt.userId, rowId: evt.rowId as string },
          );
          if (workspaceId === view.workspaceId) publishPresence();
          return;
        }
        case 'comments': {
          if (!visible || !panel || panel.workspaceId !== workspaceId) return;
          if (evt.rowId !== panel.rowId || evt.table !== panel.table) return;
          deps.emit({ type: 'collab:comments', workspaceId, table: panel.table, rowId: panel.rowId });
          return;
        }
        default:
      }
    },

    /** The workspace list was refreshed: which workspaces have collaboration. */
    setFlags(collabIds: string[], knownIds: Iterable<string>, gatedIds: string[] = []) {
      const next = new Set(collabIds);
      const before = flags;
      flags = next;
      const gatedNext = new Set(gatedIds);
      const gatedChanged = gatedNext.size !== gated.size || [...gatedNext].some((id) => !gated.has(id));
      gated = gatedNext;
      const known = new Set(knownIds);
      for (const id of [...presence.keys(), ...connections.keys()]) {
        if (!known.has(id)) api.workspaceGone(id);
      }
      const changed = next.size !== before.size || [...next].some((id) => !before.has(id));
      if (changed || gatedChanged) deps.emit({ type: 'collab:flags', collab: [...next], gated: [...gated] });
      // A flag that just turned on: the stream's hello may already be known.
      for (const id of next) if (!before.has(id)) scheduleAnnounce(id);
      if (!started) {
        started = true;
        requestUnread();
      }
    },

    /** One workspace's stream closed or the workspace was removed. */
    workspaceGone(workspaceId: string) {
      connections.delete(workspaceId);
      presence.delete(workspaceId);
      sent.delete(workspaceId);
      queued.delete(workspaceId);
      if (workspaceId === view.workspaceId) publishPresence();
    },

    /** Window shown / restored: apply what was held, in one batch. */
    setVisible(next: boolean) {
      if (visible === next) return;
      visible = next;
      if (next) {
        if (notifyWhileHidden) {
          notifyWhileHidden = false;
          requestUnread();
        }
        if (unreadEmitPending) emitUnread();
        // Own row again, and one presence snapshot for what is on screen.
        for (const ws of flags) scheduleAnnounce(ws);
        publishPresence(presenceEmitPending);
      } else {
        for (const ws of sent.keys()) scheduleAnnounce(ws);
      }
    },

    /** powerMonitor suspend (true) / resume (false). */
    setAsleep(next: boolean) {
      if (asleep === next) return;
      asleep = next;
      for (const ws of next ? [...sent.keys()] : flags) scheduleAnnounce(ws);
    },

    /** The renderer's active workspace, announced row and watched rows. */
    setView(workspaceId: string | null, announce: string | null, watch: string[]) {
      const prev = view.workspaceId;
      view = { workspaceId, announce, watch: watch.slice(0, MAX_WATCH) };
      if (prev && prev !== workspaceId) scheduleAnnounce(prev);
      if (workspaceId) scheduleAnnounce(workspaceId);
      lastPresenceJson = '';
      publishPresence();
    },

    setPanel(target: { workspaceId: string; table: CollabTable; rowId: string } | null) {
      panel = target;
    },

    /** The renderer asks (once on mount) for what it missed. */
    state(): CollabState {
      return { collab: [...flags], gated: [...gated], available, unread };
    },

    /** The window shows a new unread number after the user marked rows read. */
    refreshUnread() {
      if (!started) return;
      if (!visible) notifyWhileHidden = true;
      else requestUnread();
    },

    /** Sign-out / stopSync: nothing of this keeps running. */
    reset() {
      const hadAny = flags.size > 0 || gated.size > 0 || available || unread > 0;
      flags = new Set();
      gated = new Set();
      unread = 0;
      available = false;
      started = false;
      epoch += 1;
      unreadFetch = null;
      unreadAgain = false;
      notifyWhileHidden = false;
      unreadEmitPending = false;
      presenceEmitPending = false;
      connections.clear();
      presence.clear();
      sent.clear();
      queued.clear();
      panel = null;
      view = { workspaceId: null, announce: null, watch: [] };
      lastPresenceJson = '';
      if (hadAny) {
        deps.emit({ type: 'collab:flags', collab: [], gated: [] });
        deps.emit({ type: 'collab:unread', count: 0, available: false });
      }
    },

    /** Test hooks. */
    peek: () => ({
      visible,
      asleep,
      unread,
      available,
      flags: [...flags],
      connections: new Map(connections),
      presenceSizes: new Map([...presence].map(([k, v]) => [k, v.size])),
      sent: new Map(sent),
      queued: queued.size,
      posting,
      unreadFetching: unreadFetch !== null,
      notifyWhileHidden,
    }),
  };
  return api;
}

export type CollabHub = ReturnType<typeof createCollabHub>;
