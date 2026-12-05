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
// workspace (which also holds Globals) and one Mocks tab per collection.

export const ENVIRONMENTS_TAB_KEY = 'environments:all';
export const MOCKS_TAB_PREFIX = 'mocks:';
/** Selection inside the Environments tab that means "Globals" rather than an environment id. */
export const GLOBALS_TARGET = '__globals__';
/** Environments tab target that opens the empty "new environment" form. */
export const NEW_ENV_TARGET = '__new__';

export const mocksTabKey = (collectionId: string): string => `${MOCKS_TAB_PREFIX}${collectionId}`;

export type TabRef =
  | { kind: 'request'; id: string }
  | { kind: 'chain'; id: string }
  | { kind: 'environments' }
  | { kind: 'mocks'; id: string };

/** Typed view of a tab key. Anything that is not a known prefix is a request id. */
export function parseTab(key: string): TabRef {
  if (key === ENVIRONMENTS_TAB_KEY) return { kind: 'environments' };
  if (key.startsWith(CHAIN_TAB_PREFIX)) return { kind: 'chain', id: key.slice(CHAIN_TAB_PREFIX.length) };
  if (key.startsWith(MOCKS_TAB_PREFIX)) return { kind: 'mocks', id: key.slice(MOCKS_TAB_PREFIX.length) };
  return { kind: 'request', id: key };
}

export const isRequestTab = (key: string): boolean => parseTab(key).kind === 'request';
export const isMocksTab = (key: string): boolean => key.startsWith(MOCKS_TAB_PREFIX);
export const mocksIdOfTab = (key: string): string | null => {
  const t = parseTab(key);
  return t.kind === 'mocks' ? t.id : null;
};
/** Environments and Mocks tabs (the editors that used to be modals). */
export const isPanelTab = (key: string): boolean => {
  const k = parseTab(key).kind;
  return k === 'environments' || k === 'mocks';
};
