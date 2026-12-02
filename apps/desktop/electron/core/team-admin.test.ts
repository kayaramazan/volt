import { describe, it, expect } from 'vitest';
import { TeamAdminInput, buildTeamAdminRequest } from './team-admin';

const T = '11111111-1111-4111-8111-111111111111';
const U = '22222222-2222-4222-8222-222222222222';
const W = '33333333-3333-4333-8333-333333333333';
const req = (i: unknown) => buildTeamAdminRequest(TeamAdminInput.parse(i), U);

describe('team admin request mapping', () => {
  it('detail', () => expect(req({ op: 'detail', teamId: T })).toMatchObject({ method: 'GET', path: `/api/teams/${T}` }));
  it('role change', () =>
    expect(req({ op: 'setRole', teamId: T, userId: W, role: 'VIEWER' })).toEqual({
      method: 'PATCH',
      path: `/api/teams/${T}/members/${W}`,
      body: { role: 'VIEWER' },
      refreshWorkspaces: false,
    }));
  it('remove member does not refresh workspaces', () =>
    expect(req({ op: 'removeMember', teamId: T, userId: W })).toMatchObject({
      method: 'DELETE',
      path: `/api/teams/${T}/members/${W}`,
      refreshWorkspaces: false,
    }));
  it('leave deletes own membership and refreshes workspaces', () =>
    expect(req({ op: 'leave', teamId: T })).toMatchObject({
      method: 'DELETE',
      path: `/api/teams/${T}/members/${U}`,
      refreshWorkspaces: true,
    }));
  it('transfer', () =>
    expect(req({ op: 'transfer', teamId: T, newOwnerId: W })).toMatchObject({
      method: 'POST',
      path: `/api/teams/${T}/transfer-ownership`,
      body: { newOwnerId: W },
      refreshWorkspaces: true,
    }));
  it('delete team', () =>
    expect(req({ op: 'deleteTeam', teamId: T })).toMatchObject({ method: 'DELETE', path: `/api/teams/${T}`, refreshWorkspaces: true }));
  it('move workspace', () =>
    expect(req({ op: 'moveWorkspace', workspaceId: W, teamId: T })).toMatchObject({
      method: 'POST',
      path: `/api/workspaces/${W}/move-to-team`,
      body: { teamId: T },
      refreshWorkspaces: true,
    }));
  it('invite carries the role; resend and cancel hit the invite routes', () => {
    expect(req({ op: 'invite', teamId: T, email: 'a@x.io', role: 'VIEWER' })).toMatchObject({
      method: 'POST',
      path: `/api/teams/${T}/invite`,
      body: { email: 'a@x.io', role: 'VIEWER' },
    });
    expect(req({ op: 'resendInvite', teamId: T, inviteId: W })).toMatchObject({ method: 'POST', path: `/api/teams/${T}/invites/${W}/resend` });
    expect(req({ op: 'cancelInvite', teamId: T, inviteId: W })).toMatchObject({ method: 'DELETE', path: `/api/teams/${T}/invites/${W}` });
    expect(() => TeamAdminInput.parse({ op: 'invite', teamId: T, email: 'a@x.io', role: 'OWNER' })).toThrow();
  });
  it('rejects non-uuid ids and unknown roles (no path injection)', () => {
    expect(() => TeamAdminInput.parse({ op: 'deleteTeam', teamId: '../x' })).toThrow();
    expect(() => TeamAdminInput.parse({ op: 'setRole', teamId: T, userId: W, role: 'ADMIN' })).toThrow();
  });
});
