// F6-02 folder permissions, client side (docs/decisions/F6.md). Pure helpers,
// no React and no timers. The server is the enforcement (every write path goes
// through push); this only decides what the UI shows as read-only.
//
// Rule (fail-closed, same as the server): the workspace OWNER always passes.
// Anyone else must be listed in EVERY ancestor-or-self folder that has an
// `editors` list. `null` = no rule, `[]` = owners only.

export interface FolderAclNode {
  id: string;
  parentId: string | null;
  /** string[] (already parsed), or null/undefined = no rule. */
  editors?: readonly string[] | null;
}

/** Hard bound on the ancestor walk (cycle guard; the server uses 64 too). */
const MAX_DEPTH = 64;

/** Stored column (JSON text) or wire value to `string[] | null`. Anything odd = no rule. */
export function parseEditors(raw: unknown): string[] | null {
  if (raw == null) return null;
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(v)) return null;
  return v.filter((x): x is string => typeof x === 'string');
}

/** Column text for a pulled value; undefined keeps the stored one. */
export function encodeEditors(v: unknown): string | null {
  const list = parseEditors(v);
  return list ? JSON.stringify(list) : null;
}

/**
 * Ids of the folders this user may NOT edit, computed in one pass over the
 * folder list (memoised by the caller per collections change). Empty for the
 * OWNER, and when no folder has a rule (the common case costs one scan).
 */
export function lockedFolderIds(
  folders: readonly FolderAclNode[],
  meId: string | null | undefined,
  isOwner: boolean,
): Set<string> {
  const out = new Set<string>();
  if (isOwner || folders.length === 0) return out;
  if (!folders.some((f) => f.editors != null)) return out;
  const me = meId?.toLowerCase() ?? null;
  const byId = new Map(folders.map((f) => [f.id, f] as const));
  // Memo: folder id -> locked. A folder is locked when it or an ancestor denies me.
  const memo = new Map<string, boolean>();
  const lockedOf = (id: string): boolean => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    let cur: FolderAclNode | undefined = byId.get(id);
    let depth = 0;
    const path: string[] = [];
    let locked = false;
    while (cur && depth++ < MAX_DEPTH) {
      const known = memo.get(cur.id);
      if (known !== undefined) {
        locked = known;
        break;
      }
      path.push(cur.id);
      if (cur.editors != null && !(me && cur.editors.some((e) => e.toLowerCase() === me))) {
        locked = true;
        break;
      }
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    // Too deep or cyclic: fail closed.
    if (!locked && cur && depth >= MAX_DEPTH) locked = true;
    // A denied ancestor locks everything below it on the walked path.
    for (const p of path) memo.set(p, locked);
    return locked;
  };
  for (const f of folders) if (lockedOf(f.id)) out.add(f.id);
  return out;
}

/** Is a request (in `collectionId`) or a folder read-only for me. Root items are never locked. */
export function isFolderLocked(locked: ReadonlySet<string>, collectionId: string | null | undefined): boolean {
  return !!collectionId && locked.has(collectionId);
}

/** Wire value for "Restrict this folder" with nobody listed vs removing the rule. */
export function accessSummary(editors: readonly string[] | null | undefined): 'none' | 'owners' | 'list' {
  if (editors == null) return 'none';
  return editors.length === 0 ? 'owners' : 'list';
}
