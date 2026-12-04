// Renderer-side typings for window.volt.
// Maps each IPC channel to its typed input/output.

import type { MainEvent, IpcChannel, IpcInput, IpcOutput } from '@volt/shared';

declare global {
  interface Window {
    volt: {
      [K in IpcChannel]: (input: IpcInput<K>) => Promise<IpcOutput<K>>;
    } & {
      on(listener: (event: MainEvent) => void): () => void;
      /** F1-02: drop a viewer workspace's unpushed changes and re-pull it. */
      discardLocalChanges(workspaceId: string): Promise<{ discarded: number }>;
      /** F2-01..03: team admin (members, ownership, delete, move workspace). */
      teamAdmin(input: import('@/lib/team-admin-types').TeamAdminCall): Promise<unknown>;
      /** F2-04/05: forgot/reset password, verification, deep-link invite. */
      authExt(input: import('@/lib/auth-ext-types').AuthExtCall): Promise<import('@/lib/auth-ext-types').AuthExtResponse>;
      /** F8-07: open the web account area signed in (one-time handoff link). */
      openAccount(to: '/account/' | '/account/billing/'): Promise<{ handoff: boolean }>;
      /** F4-02/03: change history pages, entry diffs, restore, abort (nothing stored). */
      changeHistory(input: import('@/lib/change-history').ChangeHistoryCall): Promise<unknown>;
      /** F5: comments, notifications and presence view (electron/core/collab; nothing stored). */
      collab(input: import('@/lib/collab-types').CollabCall): Promise<unknown>;
      /** F6: folder access and public docs pages (electron/core/share; nothing stored). */
      share(input: import('@/lib/share-types').ShareCall): Promise<unknown>;
      /** F6b: fork, fork status, merge preview and merge (electron/core/fork; nothing stored). */
      fork(input: import('@/lib/fork-types').ForkCall): Promise<unknown>;
    };
    voltMeta: {
      channels: string[];
      buildVersion: string;
    };
  }
}

export {};
