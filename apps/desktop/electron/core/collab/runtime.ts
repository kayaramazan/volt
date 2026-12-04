// F5 collaboration wiring in the main process: the singleton hub (state in
// hub.ts), its network calls, window visibility and sleep hooks, and the
// desktop-only IPC channel `collab:call` (preload: window.volt.collab).
// The sync engine feeds SSE events to `collabHub.handleEvent`; nothing else
// runs, and nothing starts until a workspace list has been read signed in.
// (The IPC channel, window hooks and the request client live in ipc.ts, which
// the engine does not import: it needs the database connection.)

import { BrowserWindow } from 'electron';

import { authedFetch, currentUser } from '../auth/manager';
import { collabErrorFor } from './client';
import { createCollabHub, type PresencePost, type UnreadFetch } from './hub';
import { isNetworkError } from '../history';
import type { CollabEvent } from '../../../src/lib/collab-types';

function emit(event: CollabEvent) {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('volt:event', event);
}

async function fetchUnread(): Promise<UnreadFetch> {
  if (!currentUser()) return { ok: false };
  try {
    const res = await authedFetch('/api/notifications/unread-count', { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { ok: false, unsupported: (await collabErrorFor(res)) === 'UNSUPPORTED' };
    const body = (await res.json()) as { count?: unknown };
    return { ok: true, count: typeof body.count === 'number' ? Math.max(0, Math.trunc(body.count)) : 0 };
  } catch (err) {
    if (!isNetworkError(err)) console.warn('[collab] unread-count failed:', (err as Error).message);
    return { ok: false };
  }
}

async function postPresence(workspaceId: string, connectionId: string, rowId: string | null): Promise<PresencePost> {
  if (!currentUser()) return 'error';
  try {
    const res = await authedFetch('/api/sync/presence', {
      method: 'POST',
      body: JSON.stringify({ workspaceId, connectionId, rowId }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return 'ok';
    if (res.status === 404) {
      let code: unknown;
      try {
        code = ((await res.json()) as { error?: { code?: unknown } })?.error?.code;
      } catch {
        /* no body */
      }
      return code === 'PRESENCE_UNKNOWN' ? 'unknown' : 'error';
    }
    return 'error'; // 429 and the rest: dropped, the next change announces again
  } catch {
    return 'error';
  }
}

export const collabHub = createCollabHub({
  fetchUnread,
  postPresence,
  emit,
  me: () => currentUser()?.id ?? null,
});

const resetHooks: Array<() => void> = [];
/** ipc.ts registers the request client's abortAll here. */
export function onCollabReset(fn: () => void) {
  resetHooks.push(fn);
}

/** Sign-out and stopSync: abort requests, clear all collaboration state. */
export function resetCollab() {
  for (const fn of resetHooks) fn();
  collabHub.reset();
}
