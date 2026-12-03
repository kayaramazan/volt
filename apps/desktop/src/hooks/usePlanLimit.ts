// F8-07: the plan cap that applies to a workspace right now, from the cached
// `account` (sync status) and the local workspace list. No fetch; null when
// unknown (signed out, old server, legacy team without a company).

import type { PlanLimitKey } from '@volt/shared';

import { useSyncStatus, useWorkspaces } from '@/hooks/useData';
import { findWorkspace, planStatusOf, scopeLimits, workspaceScope } from '@/lib/plan';

export function usePlanLimit(workspaceId: string | null | undefined, key: PlanLimitKey): number | null {
  const { data: syncStatus } = useSyncStatus();
  const { data: workspaces } = useWorkspaces();
  const account = planStatusOf(syncStatus)?.account;
  const limits = scopeLimits(workspaceScope(account, findWorkspace(workspaces, workspaceId)));
  const v = limits?.[key];
  return typeof v === 'number' ? v : null;
}
