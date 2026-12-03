// F1-02: is this workspace read-only for the signed-in user? Derived from the
// already-loaded workspace list (role column), so no extra fetch or listener.

import { useWorkspaces } from '@/hooks/useData';
import { isWorkspaceReadOnly, readOnlyCause, type ReadOnlyCause } from '@/lib/readonly';

export function useWorkspaceReadOnly(workspaceId: string | null | undefined): boolean {
  const { data } = useWorkspaces();
  return isWorkspaceReadOnly(data, workspaceId);
}

/** F8-04: why the workspace is read-only (viewer or plan), null when editable. */
export function useReadOnlyCause(workspaceId: string | null | undefined): ReadOnlyCause {
  const { data } = useWorkspaces();
  return readOnlyCause(data, workspaceId);
}
