// F6b fork IPC: the desktop-only channel `fork:call` (preload: window.volt.fork).
// Nothing starts until the renderer opens a fork or merge dialog.

import { ipcMain } from 'electron';

import { authedFetch, currentUser } from '../auth/manager';
import { onCollabReset } from '../collab/runtime';
import { withForkSync } from '../sync/engine';
import { createForkClient } from './client';
import { ForkInput } from './input';
import type { ForkCall } from '../../../src/lib/fork-types';

const forkClient = createForkClient({
  authedFetch,
  signedIn: () => !!currentUser(),
  sync: (opts, fn) => withForkSync(opts, fn as never) as never,
});
// Sign-out / stopSync (via resetCollab): requests still running are aborted.
onCollabReset(() => forkClient.abortAll());

export function registerForkHandlers() {
  ipcMain.handle('fork:call', async (_event, rawInput) => {
    const input = ForkInput.parse(rawInput ?? {}) as ForkCall;
    console.log(`[ipc] <- fork:call ${input.op}`);
    return forkClient.call(input);
  });
}
