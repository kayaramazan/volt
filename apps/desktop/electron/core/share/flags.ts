// F6: what each workspace's plan allows for sharing (publish docs, folder
// permissions, forks), from `share` in GET /api/workspaces. One small map in
// main, bounded by the user's workspaces, replaced wholesale on every list
// refresh, cleared on stopSync/logout. An old backend sends no `share`: the
// workspace is absent from the map and the UI hides the features.
// No electron import; no timer, no listener.

export interface ShareFlags {
  publish: boolean;
  folderAcl: boolean;
  forks: boolean;
}

export type ShareFlagMap = Record<string, ShareFlags>;

/** Max workspaces tracked (the engine already bounds the list; this is a belt). */
const MAX_ENTRIES = 500;

let current: ShareFlagMap = {};

function sameFlags(a: ShareFlagMap, b: ShareFlagMap): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => {
    const x = a[k]!;
    const y = b[k];
    return !!y && x.publish === y.publish && x.folderAcl === y.folderAcl && x.forks === y.forks;
  });
}

/** Replaces the map; returns the new map when it changed, else null (nothing to broadcast). */
export function replaceShareFlags(
  remote: ReadonlyArray<{ id: string; share?: Partial<ShareFlags> | null }>,
): ShareFlagMap | null {
  const next: ShareFlagMap = {};
  let n = 0;
  for (const w of remote) {
    if (!w.share || typeof w.share !== 'object') continue;
    if (n++ >= MAX_ENTRIES) break;
    next[w.id] = { publish: w.share.publish === true, folderAcl: w.share.folderAcl === true, forks: w.share.forks === true };
  }
  if (sameFlags(current, next)) return null;
  current = next;
  return next;
}

export function shareFlagsNow(): ShareFlagMap {
  return current;
}

/** Sign-out / stopSync. Returns true when something was cleared. */
export function resetShareFlags(): boolean {
  const had = Object.keys(current).length > 0;
  current = {};
  return had;
}
