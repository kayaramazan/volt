// F5 collaboration IPC: the desktop-only channel `collab:call` (preload:
// window.volt.collab), the request client with its secret check, and the
// window visibility / sleep hooks that feed the hub (runtime.ts).

import { BrowserWindow, ipcMain, powerMonitor } from 'electron';
import { z } from 'zod';

import { authedFetch, currentUser } from '../auth/manager';
import { getRawDb } from '../db/connection';
import { createCollabClient } from './client';
import { collabHub, onCollabReset } from './runtime';
import { findSecretsInBody } from './secrets';
import type { CollabCall } from '../../../src/lib/collab-types';

export const collabClient = createCollabClient({
  authedFetch,
  signedIn: () => !!currentUser(),
  findSecrets: (workspaceId, body) => findSecretsInBody(getRawDb(), workspaceId, body),
});
onCollabReset(() => collabClient.abortAll());

/**
 * Window visibility (hide / minimize clears presence, show / restore applies
 * what was held) and system sleep. Listeners live as long as the window.
 */
export function attachCollabWindow(win: BrowserWindow) {
  const hide = () => collabHub.setVisible(false);
  const show = () => collabHub.setVisible(!win.isMinimized() && win.isVisible());
  collabHub.setVisible(!win.isMinimized() && win.isVisible()); // created with show:false
  win.on('hide', hide);
  win.on('minimize', hide);
  win.on('show', show);
  win.on('restore', show);
  const sleep = () => collabHub.setAsleep(true);
  const wake = () => collabHub.setAsleep(false);
  powerMonitor.on('suspend', sleep);
  powerMonitor.on('resume', wake);
  win.once('closed', () => {
    // macOS keeps the app alive after the window closes: nothing stays announced.
    collabHub.setVisible(false);
    collabHub.setView(null, null, []);
    collabHub.setPanel(null);
    powerMonitor.removeListener('suspend', sleep);
    powerMonitor.removeListener('resume', wake);
  });
}

const uuid = z.string().uuid();
const table = z.enum(['request', 'collection']);
const key = z.string().max(64);
const CollabInput = z.discriminatedUnion('op', [
  z.object({ op: z.literal('state') }),
  z.object({ op: z.literal('abort'), key }),
  z.object({
    op: z.literal('comments:list'),
    key,
    workspaceId: uuid,
    table,
    rowId: uuid,
    before: z.string().max(64).nullish(),
  }),
  z.object({
    op: z.literal('comments:create'),
    workspaceId: uuid,
    table,
    rowId: uuid,
    body: z.string().min(1).max(8000),
    allowSecret: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('comments:update'),
    workspaceId: uuid,
    commentId: uuid,
    body: z.string().min(1).max(8000),
    allowSecret: z.boolean().optional(),
  }),
  z.object({ op: z.literal('comments:delete'), commentId: uuid }),
  z.object({ op: z.literal('members'), key, workspaceId: uuid }),
  z.object({ op: z.literal('notifications:list'), key, before: z.string().max(32).nullish() }),
  z.object({
    op: z.literal('notifications:read'),
    ids: z.array(z.string().regex(/^\d{1,19}$/)).max(100).optional(),
    all: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('panel'),
    target: z.object({ workspaceId: uuid, table, rowId: uuid }).nullable(),
  }),
  z.object({
    op: z.literal('view'),
    workspaceId: uuid.nullable(),
    announce: uuid.nullable(),
    watch: z.array(uuid).max(4),
  }),
]);

export function registerCollabHandlers() {
  ipcMain.handle('collab:call', async (_event, rawInput) => {
    const input = CollabInput.parse(rawInput ?? {}) as CollabCall;
    // Light calls only: the op, never the body of a comment.
    if (input.op !== 'view' && input.op !== 'panel') console.log(`[ipc] <- collab:call ${input.op}`);
    switch (input.op) {
      case 'state':
        return collabHub.state();
      case 'panel':
        collabHub.setPanel(input.target);
        return { ok: true };
      case 'view':
        collabHub.setView(input.workspaceId, input.announce, input.watch);
        return { ok: true };
      default: {
        const res = await collabClient.call(input);
        // Rows were marked read: the one integer moves (one fetch, coalesced).
        if (input.op === 'notifications:read' && res.ok) collabHub.refreshUnread();
        return res;
      }
    }
  });
}
