// Centralized modal state so any component can open / close global modals
// without prop drilling.

import { create } from 'zustand';

type ModalKind =
  | { kind: 'none' }
  | { kind: 'command-palette' }
  | { kind: 'import' }
  | { kind: 'new-request'; collectionId: string | null }
  | { kind: 'new-collection'; parentId: string | null }
  // focusKey (F1-04 "Set value"): focus that variable's value cell on open.
  | { kind: 'edit-environment'; environmentId: string | null; focusKey?: string }
  | { kind: 'new-workspace' }
  | { kind: 'move-workspace'; workspaceId: string }
  | { kind: 'settings' }
  | { kind: 'teams' }
  | { kind: 'globals' }
  | { kind: 'collection-docs'; collectionId: string }
  | { kind: 'request-docs'; requestId: string }
  | { kind: 'add-example'; requestId: string }
  | { kind: 'export-collection'; collectionId: string; collectionName: string }
  | { kind: 'global-search' }
  | { kind: 'response-diff'; leftId: string; rightId: string }
  | { kind: 'websocket' }
  | { kind: 'collection-mocks'; collectionId: string }
  | { kind: 'collection-variables'; collectionId: string }
  | { kind: 'collection-auth'; collectionId: string; tab?: 'auth' | 'headers' | 'access' }
  | { kind: 'mock-settings' }
  | { kind: 'plugins' }
  | { kind: 'mcp' }
  | { kind: 'conflicts'; workspaceId: string }
  // F4-02: change history of a request or folder (lazy dialog).
  | { kind: 'change-history'; workspaceId: string; table: 'request' | 'collection'; rowId: string; name: string }
  // F5-01 / F5-02: comments of a request or folder, and the notifications list (lazy dialogs).
  | { kind: 'comments'; workspaceId: string; table: 'request' | 'collection'; rowId: string; name: string }
  | { kind: 'notifications' }
  // F6b: fork a collection into another team workspace; fork status and merge (lazy dialogs).
  | { kind: 'fork-collection'; workspaceId: string; collectionId: string; name: string }
  | { kind: 'fork-merge'; workspaceId: string; collectionId: string; forkId: string; name: string }
  | {
      kind: 'codegen';
      title: string;
      request: {
        method: string;
        url: string;
        headers: Record<string, string>;
        body: unknown;
      };
    };

interface ModalState {
  current: ModalKind;
  open: (modal: Exclude<ModalKind, { kind: 'none' }>) => void;
  close: () => void;
}

export const useModals = create<ModalState>((set) => ({
  current: { kind: 'none' },
  open: (modal) => set({ current: modal }),
  close: () => set({ current: { kind: 'none' } }),
}));
