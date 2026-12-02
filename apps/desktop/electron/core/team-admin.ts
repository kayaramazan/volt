// F2-01..03: desktop-only team administration channel (not in the shared IPC
// contract). Pure mapping from an operation to the backend request so the
// wiring is unit-testable without Electron.

import { z } from 'zod';

const uuid = z.string().uuid();

export const TeamAdminInput = z.discriminatedUnion('op', [
  z.object({ op: z.literal('detail'), teamId: uuid }),
  z.object({ op: z.literal('setRole'), teamId: uuid, userId: uuid, role: z.enum(['OWNER', 'EDITOR', 'VIEWER']) }),
  z.object({ op: z.literal('removeMember'), teamId: uuid, userId: uuid }),
  z.object({ op: z.literal('leave'), teamId: uuid }),
  z.object({ op: z.literal('transfer'), teamId: uuid, newOwnerId: uuid }),
  z.object({ op: z.literal('deleteTeam'), teamId: uuid }),
  z.object({ op: z.literal('invite'), teamId: uuid, email: z.string().email().max(320), role: z.enum(['EDITOR', 'VIEWER']) }),
  z.object({ op: z.literal('resendInvite'), teamId: uuid, inviteId: uuid }),
  z.object({ op: z.literal('cancelInvite'), teamId: uuid, inviteId: uuid }),
  z.object({ op: z.literal('moveWorkspace'), workspaceId: uuid, teamId: uuid }),
]);
export type TeamAdminInput = z.infer<typeof TeamAdminInput>;

export interface TeamAdminRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** The local workspace list must be re-read afterwards (membership/ownership changed). */
  refreshWorkspaces: boolean;
}

export function buildTeamAdminRequest(input: TeamAdminInput, selfUserId: string): TeamAdminRequest {
  switch (input.op) {
    case 'detail':
      return { method: 'GET', path: `/api/teams/${input.teamId}`, refreshWorkspaces: false };
    case 'setRole':
      return {
        method: 'PATCH',
        path: `/api/teams/${input.teamId}/members/${input.userId}`,
        body: { role: input.role },
        refreshWorkspaces: false,
      };
    case 'removeMember':
      return { method: 'DELETE', path: `/api/teams/${input.teamId}/members/${input.userId}`, refreshWorkspaces: false };
    case 'leave':
      return { method: 'DELETE', path: `/api/teams/${input.teamId}/members/${selfUserId}`, refreshWorkspaces: true };
    case 'transfer':
      return {
        method: 'POST',
        path: `/api/teams/${input.teamId}/transfer-ownership`,
        body: { newOwnerId: input.newOwnerId },
        refreshWorkspaces: true,
      };
    case 'deleteTeam':
      return { method: 'DELETE', path: `/api/teams/${input.teamId}`, refreshWorkspaces: true };
    case 'invite':
      return {
        method: 'POST',
        path: `/api/teams/${input.teamId}/invite`,
        body: { email: input.email, role: input.role },
        refreshWorkspaces: false,
      };
    case 'resendInvite':
      return { method: 'POST', path: `/api/teams/${input.teamId}/invites/${input.inviteId}/resend`, refreshWorkspaces: false };
    case 'cancelInvite':
      return { method: 'DELETE', path: `/api/teams/${input.teamId}/invites/${input.inviteId}`, refreshWorkspaces: false };
    case 'moveWorkspace':
      return {
        method: 'POST',
        path: `/api/workspaces/${input.workspaceId}/move-to-team`,
        body: { teamId: input.teamId },
        refreshWorkspaces: true,
      };
  }
}
