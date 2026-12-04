import { prisma } from '@volt/db';
import type { TeamRole } from '@volt/shared';
import { AppError } from '../common/app.error';
import { EntitlementService, type Account, type WsRef } from '../entitlements/entitlement.service';
import type { WorkspaceService } from '../workspace/workspace.service';

export interface CollabAccess {
  workspace: { id: string; name: string; ownerTeamId: string };
  role: TeamRole;
  account: Account;
  ws: WsRef;
  /** The plan includes collaboration (Business, trial and grace included). */
  collab: boolean;
}

/**
 * F5 gating shared by comments, notifications and presence. Only team
 * workspaces take part: a personal workspace or a non-member answers 404.
 * Reads work on any plan; writes need the feature (402) on a writable
 * account (403 PLAN_READ_ONLY).
 */
export class CollabGate {
  constructor(
    private readonly workspaces: Pick<WorkspaceService, 'assertRole'>,
    private readonly entitlements: EntitlementService,
  ) {}

  async read(userId: string, workspaceId: string, min: TeamRole = 'VIEWER'): Promise<CollabAccess> {
    const { workspace, role } = await this.workspaces.assertRole(userId, workspaceId, min);
    if (!workspace.ownerTeamId) throw new AppError('WORKSPACE_NOT_FOUND', 404);
    const { account, ws } = await this.entitlements.forWorkspace(prisma, workspaceId);
    return {
      workspace: { id: workspace.id, name: workspace.name, ownerTeamId: workspace.ownerTeamId },
      role,
      account,
      ws,
      collab: this.entitlements.hasFeature(account, 'collaboration'),
    };
  }

  async write(userId: string, workspaceId: string, min: TeamRole = 'VIEWER'): Promise<CollabAccess> {
    const access = await this.read(userId, workspaceId, min);
    await this.entitlements.assertWritable(prisma, access.account, access.ws);
    if (!access.collab) throw this.entitlements.limitError(access.account, 'collaboration', 0, 0);
    return access;
  }
}
