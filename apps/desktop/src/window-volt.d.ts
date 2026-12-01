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
    };
    voltMeta: {
      channels: string[];
      buildVersion: string;
    };
  }
}

export {};
