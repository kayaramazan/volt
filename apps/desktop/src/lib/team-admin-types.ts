// Renderer-side shape of the desktop-only `teamAdmin` IPC channel (F2-01..03).
// Mirrors electron/core/team-admin.ts; defined locally because the shared IPC
// contract is not touched in this phase.

export type TeamRoleValue = 'OWNER' | 'EDITOR' | 'VIEWER';

export type TeamAdminCall =
  | { op: 'detail'; teamId: string }
  | { op: 'setRole'; teamId: string; userId: string; role: TeamRoleValue }
  | { op: 'removeMember'; teamId: string; userId: string }
  | { op: 'leave'; teamId: string }
  | { op: 'transfer'; teamId: string; newOwnerId: string }
  | { op: 'deleteTeam'; teamId: string }
  | { op: 'invite'; teamId: string; email: string; role: 'EDITOR' | 'VIEWER' }
  | { op: 'resendInvite'; teamId: string; inviteId: string }
  | { op: 'cancelInvite'; teamId: string; inviteId: string }
  | { op: 'moveWorkspace'; workspaceId: string; teamId: string };

export interface TeamMember {
  userId: string;
  role: string;
  user: { id?: string; email: string; name: string };
  /** F8-01: grandfathered member from another company. Absent on old servers (= false). */
  guest?: boolean;
}

export interface TeamSummary {
  id: string;
  name: string;
  members?: TeamMember[];
  role?: string;
  _count?: { members: number };
}

export interface TeamInviteRow {
  id: string;
  email: string;
  role?: string;
  expiresAt: string;
  /** Only present for owners. */
  code?: string;
}

export type InviteMail = 'sent' | 'failed' | 'disabled';
export interface InviteResult {
  mail?: InviteMail;
  mailConfigured?: boolean;
  link?: string;
  code?: string;
}
