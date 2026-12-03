// F2-01..03: who sees which team-admin control. Pure functions so the
// owner/editor/viewer rules are unit-tested; the server enforces the same
// rules with 403s.

import type { TeamAdminCall, TeamMember, TeamSummary, TeamRoleValue } from './team-admin-types';
import { companyErrorText, parseVoltError } from '@/lib/plan';

export const MEMBER_PAGE_SIZE = 25;

/** F8-ui A5: tooltip of the muted "Guest" badge. */
export const GUEST_TOOLTIP = "Guest: belongs to another company. Keeps access and uses a seat. Can't be added to new teams.";

/** A missing flag (old server) means not a guest. */
export function isGuest(m: Pick<TeamMember, 'guest'>): boolean {
  return m.guest === true;
}

export function normalizeRole(role: string | undefined | null): TeamRoleValue | null {
  const r = role?.toUpperCase();
  return r === 'OWNER' || r === 'EDITOR' || r === 'VIEWER' ? r : null;
}

export function findSelf(members: TeamMember[] | undefined, email: string | null | undefined): TeamMember | undefined {
  if (!email) return undefined;
  const e = email.toLowerCase();
  return members?.find((m) => m.user.email.toLowerCase() === e);
}

export function viewerRole(team: TeamSummary, email: string | null | undefined): TeamRoleValue | null {
  return normalizeRole(findSelf(team.members, email)?.role ?? team.role);
}

export interface MemberRowView {
  isSelf: boolean;
  /** Role Select instead of plain text. */
  canChangeRole: boolean;
  canRemove: boolean;
}

export function memberRowView(viewer: TeamRoleValue | null, member: TeamMember, selfUserId: string | null): MemberRowView {
  const isSelf = !!selfUserId && member.userId === selfUserId;
  const owner = viewer === 'OWNER';
  return { isSelf, canChangeRole: owner && !isSelf, canRemove: owner && !isSelf };
}

export function ownerCount(members: TeamMember[]): number {
  return members.filter((m) => normalizeRole(m.role) === 'OWNER').length;
}

export interface TeamFooterView {
  showLeave: boolean;
  /** Owner who is the only owner: show the transfer hint instead of Leave. */
  soleOwnerHint: boolean;
  showTransferDelete: boolean;
}

export function teamFooterView(viewer: TeamRoleValue | null, members: TeamMember[]): TeamFooterView {
  if (!viewer) return { showLeave: false, soleOwnerHint: false, showTransferDelete: false };
  if (viewer !== 'OWNER') return { showLeave: true, soleOwnerHint: false, showTransferDelete: false };
  const sole = ownerCount(members) <= 1;
  return { showLeave: !sole, soleOwnerHint: sole, showTransferDelete: true };
}

/** Members eligible as new owner: everyone but the caller. */
export function transferCandidates(members: TeamMember[], selfUserId: string | null): TeamMember[] {
  return members.filter((m) => m.userId !== selfUserId);
}

export function deleteConfirmed(teamName: string, typed: string): boolean {
  return typed === teamName;
}

/** Teams a workspace can be created in / moved to: owner or editor only. */
export function writableTeams(teams: TeamSummary[] | undefined, email: string | null | undefined): TeamSummary[] {
  if (!teams) return [];
  return teams.filter((t) => {
    const r = viewerRole(t, email);
    return r === 'OWNER' || r === 'EDITOR';
  });
}

export function pageSlice<T>(items: T[], pages: number): { shown: T[]; hasMore: boolean } {
  const n = pages * MEMBER_PAGE_SIZE;
  return { shown: items.slice(0, n), hasMore: items.length > n };
}

const ERRORS: Record<string, string> = {
  CANNOT_REMOVE_LAST_OWNER: 'You are the only owner. Transfer ownership before leaving.',
  NOT_TEAM_OWNER: 'You no longer have permission to do that.',
  TEAM_VIEWER_READ_ONLY: 'You no longer have permission to do that.',
  RATE_LIMITED: 'Wait a moment before resending.',
};

/** Maps a team-admin failure to user copy; `fallback` is the spec's generic line. */
export function teamAdminErrorMessage(err: unknown, fallback: string): string {
  // F8-07: drop the optional "\nVOLT_DETAILS:<json>" line main appends.
  const company = companyErrorText(parseVoltError(err));
  if (company) return company;
  const raw = (err instanceof Error ? err.message : String(err)).replace(/\nVOLT_DETAILS:.*$/, '');
  const m = /VOLT_ERR:([A-Z_]+)(?:\|([\s\S]*))?/.exec(raw);
  if (!m) return fallback;
  const code = m[1]!;
  if (ERRORS[code]) return ERRORS[code]!;
  // Plan limit: the server message names the limit and is the useful part.
  if (code === 'PLAN_LIMIT_EXCEEDED' && m[2]) return m[2];
  return fallback;
}

/** Operations that change membership/ownership also change the local workspace list. */
export function teamAdminInvalidations(call: TeamAdminCall): Array<readonly unknown[]> {
  const keys: Array<readonly unknown[]> = [['teams']];
  if ('teamId' in call) keys.push(['team-detail', call.teamId]);
  if (['leave', 'transfer', 'deleteTeam', 'moveWorkspace'].includes(call.op)) keys.push(['workspaces']);
  return keys;
}
