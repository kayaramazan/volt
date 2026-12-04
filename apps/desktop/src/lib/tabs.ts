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
