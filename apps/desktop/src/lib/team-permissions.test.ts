import { describe, it, expect } from 'vitest';
import {
  deleteConfirmed,
  isGuest,
  memberRowView,
  pageSlice,
  teamAdminErrorMessage,
  teamAdminInvalidations,
  teamFooterView,
  transferCandidates,
  viewerRole,
  writableTeams,
} from './team-permissions';
import type { TeamMember, TeamSummary } from './team-admin-types';

const m = (userId: string, role: string, email = `${userId}@x.io`): TeamMember => ({
  userId,
  role,
  user: { email, name: userId },
});
const team = (members: TeamMember[], name = 'Acme'): TeamSummary => ({ id: 't1', name, members });

describe('member row visibility', () => {
  const owner = m('o', 'OWNER');
  const editor = m('e', 'EDITOR');
  it('owner can change role and remove others, never own row', () => {
    expect(memberRowView('OWNER', editor, 'o')).toEqual({ isSelf: false, canChangeRole: true, canRemove: true });
    expect(memberRowView('OWNER', owner, 'o')).toEqual({ isSelf: true, canChangeRole: false, canRemove: false });
  });
  it('editor and viewer get no controls', () => {
    for (const v of ['EDITOR', 'VIEWER'] as const) {
      expect(memberRowView(v, owner, 'e')).toMatchObject({ canChangeRole: false, canRemove: false });
    }
  });
});

describe('team footer', () => {
  it('editor and viewer can leave but not transfer or delete', () => {
    const members = [m('o', 'OWNER'), m('e', 'EDITOR')];
    for (const v of ['EDITOR', 'VIEWER'] as const) {
      expect(teamFooterView(v, members)).toEqual({ showLeave: true, soleOwnerHint: false, showTransferDelete: false });
    }
  });
  it('sole owner cannot leave and sees the transfer hint', () => {
    expect(teamFooterView('OWNER', [m('o', 'OWNER'), m('e', 'EDITOR')])).toEqual({
      showLeave: false,
      soleOwnerHint: true,
      showTransferDelete: true,
    });
  });
  it('owner with a co-owner can leave', () => {
    expect(teamFooterView('OWNER', [m('o', 'OWNER'), m('p', 'OWNER')]).showLeave).toBe(true);
  });
  it('unknown role shows nothing', () => {
    expect(teamFooterView(null, [])).toEqual({ showLeave: false, soleOwnerHint: false, showTransferDelete: false });
  });
});

describe('transfer and delete helpers', () => {
  it('transfer candidates exclude the caller', () => {
    expect(transferCandidates([m('o', 'OWNER'), m('e', 'EDITOR')], 'o').map((x) => x.userId)).toEqual(['e']);
  });
  it('delete needs the exact team name', () => {
    expect(deleteConfirmed('Acme', 'Acme')).toBe(true);
    expect(deleteConfirmed('Acme', 'acme')).toBe(false);
    expect(deleteConfirmed('Acme', 'Acme ')).toBe(false);
    expect(deleteConfirmed('Acme', '')).toBe(false);
  });
});

describe('writable teams (picker)', () => {
  it('lists owner/editor teams, hides viewer teams', () => {
    const a = { ...team([m('me', 'OWNER', 'me@x.io')]), id: 'a' };
    const b = { ...team([m('me', 'VIEWER', 'me@x.io')]), id: 'b' };
    const c = { ...team([m('me', 'EDITOR', 'ME@x.io')]), id: 'c' };
    expect(writableTeams([a, b, c], 'me@x.io').map((t) => t.id)).toEqual(['a', 'c']);
    expect(viewerRole(b, 'me@x.io')).toBe('VIEWER');
    expect(writableTeams(undefined, 'me@x.io')).toEqual([]);
    expect(writableTeams([a], null)).toEqual([]);
  });
});

describe('paging', () => {
  it('shows 25 per page', () => {
    const items = Array.from({ length: 60 }, (_, i) => i);
    expect(pageSlice(items, 1)).toMatchObject({ hasMore: true });
    expect(pageSlice(items, 1).shown).toHaveLength(25);
    expect(pageSlice(items, 3)).toMatchObject({ hasMore: false });
    expect(pageSlice(items, 3).shown).toHaveLength(60);
  });
});

describe('errors and invalidation', () => {
  it('maps codes to copy and falls back to the generic line', () => {
    expect(teamAdminErrorMessage(new Error('VOLT_ERR:CANNOT_REMOVE_LAST_OWNER|x'), 'f')).toMatch(/only owner/);
    expect(teamAdminErrorMessage(new Error('VOLT_ERR:NOT_TEAM_OWNER|x'), 'f')).toBe(
      'You no longer have permission to do that.',
    );
    expect(teamAdminErrorMessage(new Error('VOLT_ERR:PLAN_LIMIT_EXCEEDED|Workspace limit reached'), 'f')).toBe(
      'Workspace limit reached',
    );
    expect(teamAdminErrorMessage(new Error('VOLT_ERR:RATE_LIMITED|slow down'), 'f')).toBe('Wait a moment before resending.');
    expect(teamAdminErrorMessage(new Error('boom'), 'fallback')).toBe('fallback');
  });
  it('role changes refresh teams only; leave/delete/move also refresh workspaces', () => {
    const keys = (c: Parameters<typeof teamAdminInvalidations>[0]) => teamAdminInvalidations(c).map((k) => k[0]);
    expect(keys({ op: 'setRole', teamId: 't', userId: 'u', role: 'EDITOR' })).not.toContain('workspaces');
    expect(keys({ op: 'leave', teamId: 't' })).toContain('workspaces');
    expect(keys({ op: 'deleteTeam', teamId: 't' })).toContain('workspaces');
    expect(keys({ op: 'moveWorkspace', workspaceId: 'w', teamId: 't' })).toContain('workspaces');
  });
});

describe('F8 guest flag', () => {
  it('a missing flag (old server) is not a guest', () => {
    expect(isGuest({})).toBe(false);
    expect(isGuest({ guest: false })).toBe(false);
    expect(isGuest({ guest: true })).toBe(true);
  });
});
