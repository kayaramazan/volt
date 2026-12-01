// F1-02: is this workspace read-only for the signed-in user? Derived from the
// already-loaded workspace list (role column), so no extra fetch or listener.

import { useWorkspaces } from '@/hooks/useData';
import { isWorkspaceReadOnly } from '@/lib/readonly';

export function useWorkspaceReadOnly(workspaceId: string | null | undefined): boolean {
  const { data } = useWorkspaces();
  return isWorkspaceReadOnly(data, workspaceId);
}
