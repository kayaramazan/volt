// F6 sharing IPC: the desktop-only channel `share:call` (preload:
// window.volt.share). Nothing starts until the renderer opens a sharing UI.

import { ipcMain, shell } from 'electron';
import { z } from 'zod';

import { authedFetch, currentUser, getApiBase } from '../auth/manager';
import { findSecretsInBody } from '../collab/secrets';
import { getRawDb } from '../db/connection';
import { createShareClient } from './client';
import { shareFlagsNow } from './flags';
import type { ShareCall } from '../../../src/lib/share-types';

const shareClient = createShareClient({
  authedFetch,
  signedIn: () => !!currentUser(),
  findSecrets: (workspaceId, text) => findSecretsInBody(getRawDb(), workspaceId, text),
  base: getApiBase,
  openExternal: (url) => shell.openExternal(url),
});

const uuid = z.string().uuid();
const ShareInput = z.discriminatedUnion('op', [
  z.object({ op: z.literal('state') }),
  z.object({ op: z.literal('linkBase') }),
  z.object({ op: z.literal('docs:list'), workspaceId: uuid }),
  z.object({ op: z.literal('docs:preview'), workspaceId: uuid, collectionId: uuid, bodies: z.boolean() }),
  z.object({
    op: z.literal('docs:publish'),
    workspaceId: uuid,
    collectionId: uuid,
    bodies: z.boolean(),
    allowSecret: z.boolean().optional(),
    openAfter: z.boolean().optional(),
  }),
  z.object({ op: z.literal('docs:unpublish'), workspaceId: uuid, collectionId: uuid }),
  z.object({
    op: z.literal('folder:access'),
    workspaceId: uuid,
    collectionId: uuid,
    editors: z.array(uuid).max(100).nullable(),
  }),
]);

export function registerShareHandlers() {
  ipcMain.handle('share:call', async (_event, rawInput) => {
    const input = ShareInput.parse(rawInput ?? {}) as ShareCall;
    switch (input.op) {
      case 'state':
        return { flags: shareFlagsNow() };
      case 'linkBase':
        return { base: getApiBase() };
      default:
        console.log(`[ipc] <- share:call ${input.op}`);
        return shareClient.call(input);
    }
  });
}
