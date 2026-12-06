// Tab keys for the shared tab strip. A tab is either a request (its plain id)
// or a chain board (`chain:<id>`), kept in one ordered list.

export const CHAIN_TAB_PREFIX = 'chain:';

/**
 * Most chain tabs open at once. Equal to MAX_OPEN_BOARDS in stores/chain.ts
 * (a test pins that), so every open chain tab can keep its board cached.
 * Duplicated here so the selection store does not pull in the chain store.
 */
export const MAX_CHAIN_TABS = 8;

export const chainTabKey = (chainId: string): string => `${CHAIN_TAB_PREFIX}${chainId}`;
export const isChainTab = (key: string): boolean => key.startsWith(CHAIN_TAB_PREFIX);
export const chainIdOfTab = (key: string): string | null =>
  isChainTab(key) ? key.slice(CHAIN_TAB_PREFIX.length) : null;

// Panel tabs: editors that used to be modals. One Environments tab per
// workspace (which also holds Globals) and one Folder tab per collection
// (overview, documentation editor, auth, headers, variables, mocks, access).

export const ENVIRONMENTS_TAB_KEY = 'environments:all';
export const FOLDER_TAB_PREFIX = 'folder:';
/** Pre-v5 key of a collection's Mocks tab; read as that folder's tab. */
export const LEGACY_MOCKS_TAB_PREFIX = 'mocks:';
/** Selection inside the Environments tab that means "Globals" rather than an environment id. */
export const GLOBALS_TARGET = '__globals__';
/** Environments tab target that opens the empty "new environment" form. */
export const NEW_ENV_TARGET = '__new__';

/** Sections of a folder tab, in strip order. `access` only shows in team workspaces. */
export const FOLDER_SECTIONS = ['overview', 'docs', 'auth', 'headers', 'variables', 'mocks', 'access'] as const;
export type FolderSection = (typeof FOLDER_SECTIONS)[number];
export const isFolderSection = (v: unknown): v is FolderSection =>
  typeof v === 'string' && (FOLDER_SECTIONS as readonly string[]).includes(v);

export const folderTabKey = (collectionId: string): string => `${FOLDER_TAB_PREFIX}${collectionId}`;

export type TabRef =
  | { kind: 'request'; id: string }
  | { kind: 'chain'; id: string }
  | { kind: 'environments' }
  | { kind: 'folder'; id: string };

/** Typed view of a tab key. Anything that is not a known prefix is a request id. */
export function parseTab(key: string): TabRef {
  if (key === ENVIRONMENTS_TAB_KEY) return { kind: 'environments' };
  if (key.startsWith(CHAIN_TAB_PREFIX)) return { kind: 'chain', id: key.slice(CHAIN_TAB_PREFIX.length) };
  if (key.startsWith(FOLDER_TAB_PREFIX)) return { kind: 'folder', id: key.slice(FOLDER_TAB_PREFIX.length) };
  if (key.startsWith(LEGACY_MOCKS_TAB_PREFIX)) return { kind: 'folder', id: key.slice(LEGACY_MOCKS_TAB_PREFIX.length) };
  return { kind: 'request', id: key };
}

/** Current key for a tab key that may be a legacy `mocks:<id>`. */
export function normalizeTabKey(key: string): string {
  return key.startsWith(LEGACY_MOCKS_TAB_PREFIX) ? folderTabKey(key.slice(LEGACY_MOCKS_TAB_PREFIX.length)) : key;
}

export const isRequestTab = (key: string): boolean => parseTab(key).kind === 'request';
export const isFolderTab = (key: string): boolean => parseTab(key).kind === 'folder';
export const folderIdOfTab = (key: string): string | null => {
  const t = parseTab(key);
  return t.kind === 'folder' ? t.id : null;
};
/** Environments and Folder tabs (the editors that used to be modals). */
export const isPanelTab = (key: string): boolean => {
  const k = parseTab(key).kind;
  return k === 'environments' || k === 'folder';
};
