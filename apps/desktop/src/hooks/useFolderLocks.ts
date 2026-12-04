// F6-02: folders the signed-in user may not edit, derived from the collections
// the sidebar already holds (one memo pass per collections change; no request,
// no listener). Only honoured when `editors` came from a backend at v4+ (the
// list query already nulls it otherwise). The OWNER is never locked.

import { useMemo } from 'react';

import { useMe } from '@/components/history/LastEdited';
import { useWorkspaceRole } from '@/hooks/useCollab';
import { useCollections } from '@/hooks/useData';
import { lockedFolderIds, parseEditors, type FolderAclNode } from '@/lib/folder-acl';

const NONE: ReadonlySet<string> = new Set();

export function useFolderLocks(workspaceId: string | null | undefined): ReadonlySet<string> {
  const { data: collections } = useCollections(workspaceId ?? null);
  const { meId } = useMe();
  const role = useWorkspaceRole(workspaceId);
  return useMemo(() => {
    if (!collections || role === 'OWNER') return NONE;
    const nodes = (collections as Array<{ id: string; parentId?: string | null; editors?: unknown }>).map(
      (c): FolderAclNode => ({ id: c.id, parentId: c.parentId ?? null, editors: parseEditors(c.editors) }),
    );
    const locked = lockedFolderIds(nodes, meId, false);
    return locked.size === 0 ? NONE : locked;
  }, [collections, meId, role]);
}
