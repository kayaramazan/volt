// F2-01..03 server-side rules behind the desktop team:admin channel.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { prisma, TeamRole } from '@volt/db';
import { randomUUID } from 'node:crypto';
import { TeamService } from '../src/team/team.service';
import { TeamController } from '../src/team/team.controller';
import { WorkspaceService } from '../src/workspace/workspace.service';
import { WorkspaceController } from '../src/workspace/workspace.controller';
import { AppError } from '../src/common/app.error';
import type { RequestUser } from '../src/common/decorators/current-user.decorator';
import { dbTestsEnabled } from './db-guard';

const errOf = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e) => (e instanceof AppError ? { code: e.code, status: e.status } : { code: String((e as Error).message), status: (e as { status?: number }).status ?? 500 }),
  );

describe.skipIf(!dbTestsEnabled())('F2 team admin (server rules)', () => {
  const teams = new TeamService();
  const ctl = new TeamController(teams);
  const wsCtl = new WorkspaceController(new WorkspaceService(teams));
  let owner: RequestUser, owner2: RequestUser, editor: RequestUser, viewer: RequestUser, outsider: RequestUser;
  let teamId: string;
  const mk = async (email: string): Promise<RequestUser> => {
    const u = await prisma.user.create({ data: { email, passwordHash: 'x', name: email } });
    return { id: u.id, email: u.email, name: u.name };
  };
  const role = async (u: RequestUser) =>
    (await prisma.teamMember.findUnique({ where: { teamId_userId: { teamId, userId: u.id } } }))?.role ?? null;

  beforeEach(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    [owner, owner2, editor, viewer, outsider] = await Promise.all(['o', 'o2', 'e', 'v', 'x'].map((n) => mk(`${n}@volt.test`)));
    const t = await prisma.team.create({
      data: {
        name: 'T',
        ownerId: owner.id,
        members: {
          create: [
            { userId: owner.id, role: TeamRole.OWNER },
            { userId: editor.id, role: TeamRole.EDITOR },
            { userId: viewer.id, role: TeamRole.VIEWER },
          ],
        },
      },
    });
    teamId = t.id;
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, teams, workspaces CASCADE');
    await prisma.$disconnect();
  });

  it('F2-01 owner changes EDITOR <-> VIEWER', async () => {
    await ctl.updateRole(owner, teamId, editor.id, { role: TeamRole.VIEWER });
    expect(await role(editor)).toBe('VIEWER');
    await ctl.updateRole(owner, teamId, editor.id, { role: TeamRole.EDITOR });
    expect(await role(editor)).toBe('EDITOR');
  });

  it('F2-01 negative: EDITOR/VIEWER cannot change roles or remove others (403, state unchanged)', async () => {
    for (const actor of [editor, viewer]) {
      expect(await errOf(ctl.updateRole(actor, teamId, viewer.id, { role: TeamRole.EDITOR }))).toMatchObject({ code: 'NOT_TEAM_OWNER', status: 403 });
      expect(await errOf(ctl.removeMember(actor, teamId, owner.id))).toMatchObject({ code: 'NOT_TEAM_OWNER', status: 403 });
    }
    expect(await role(viewer)).toBe('VIEWER');
    expect(await role(owner)).toBe('OWNER');
  });

  it('F2-01 owner removes a member; their workspace list no longer includes team workspaces', async () => {
    await prisma.workspace.create({ data: { name: 'W', ownerTeamId: teamId } });
    expect((await wsCtl.list(editor)).team).toHaveLength(1);
    await ctl.removeMember(owner, teamId, editor.id);
    expect((await wsCtl.list(editor)).team).toHaveLength(0);
  });

  it('F2-01 any member can leave; the last owner cannot (409 CANNOT_REMOVE_LAST_OWNER)', async () => {
    await ctl.removeMember(viewer, teamId, viewer.id);
    expect(await role(viewer)).toBeNull();
    expect(await errOf(ctl.removeMember(owner, teamId, owner.id))).toMatchObject({ code: 'CANNOT_REMOVE_LAST_OWNER', status: 409 });
    expect(await role(owner)).toBe('OWNER');
  });

  it('F2-01 sole owner cannot demote self; with a second owner they can', async () => {
    expect(await errOf(ctl.updateRole(owner, teamId, owner.id, { role: TeamRole.EDITOR }))).toMatchObject({ code: 'CANNOT_REMOVE_LAST_OWNER', status: 409 });
    await prisma.teamMember.create({ data: { teamId, userId: owner2.id, role: TeamRole.OWNER } });
    await ctl.updateRole(owner, teamId, owner.id, { role: TeamRole.EDITOR });
    expect(await role(owner)).toBe('EDITOR');
  });

  it('F2-01 non-member target of a role change is a clean 4xx, not a 500', async () => {
    const e = await errOf(ctl.updateRole(owner, teamId, outsider.id, { role: TeamRole.EDITOR }));
    expect(e!.status).toBeLessThan(500);
  });

  it('F2-02 transfer: new owner OWNER, old owner EDITOR', async () => {
    await ctl.transferOwnership(owner, teamId, { newOwnerId: editor.id });
    expect(await role(editor)).toBe('OWNER');
    expect(await role(owner)).toBe('EDITOR');
    expect((await prisma.team.findUniqueOrThrow({ where: { id: teamId } })).ownerId).toBe(editor.id);
  });

  it('F2-02 transfer to a non-member is rejected and nothing changes', async () => {
    expect(await errOf(ctl.transferOwnership(owner, teamId, { newOwnerId: outsider.id }))).toMatchObject({ code: 'NOT_TEAM_MEMBER', status: 404 });
    expect(await role(owner)).toBe('OWNER');
  });

  it('F2-02 transfer to self must not leave the team without an OWNER', async () => {
    await ctl.transferOwnership(owner, teamId, { newOwnerId: owner.id }).catch(() => undefined);
    const owners = await prisma.teamMember.count({ where: { teamId, role: TeamRole.OWNER } });
    expect(owners).toBeGreaterThanOrEqual(1);
  });

  it('F2-02 negative: EDITOR/VIEWER transfer and delete -> 403, team and workspaces intact', async () => {
    await prisma.workspace.create({ data: { name: 'W', ownerTeamId: teamId } });
    for (const actor of [editor, viewer]) {
      expect(await errOf(ctl.transferOwnership(actor, teamId, { newOwnerId: actor.id }))).toMatchObject({ code: 'NOT_TEAM_OWNER', status: 403 });
      expect(await errOf(ctl.delete(actor, teamId))).toMatchObject({ code: 'NOT_TEAM_OWNER', status: 403 });
    }
    expect(await prisma.team.count({ where: { id: teamId } })).toBe(1);
    expect(await prisma.workspace.count({ where: { ownerTeamId: teamId } })).toBe(1);
  });

  it('F2-02 delete team: members lose the team workspaces from their list', async () => {
    await prisma.workspace.create({ data: { name: 'W', ownerTeamId: teamId } });
    await ctl.delete(owner, teamId);
    expect((await wsCtl.list(editor)).team).toHaveLength(0);
    expect((await wsCtl.list(owner)).team).toHaveLength(0);
  });

  it('F2-03 move: data kept (same id/revision), ownership switches; list reflects it', async () => {
    const ws = await prisma.workspace.create({ data: { name: 'Mine', ownerUserId: editor.id } });
    const col = await prisma.collection.create({ data: { id: randomUUID(), workspaceId: ws.id, name: 'c', revision: 1n } as never });
    await wsCtl.moveToTeam(editor, ws.id, { teamId });
    const after = await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } });
    expect(after.ownerUserId).toBeNull();
    expect(after.ownerTeamId).toBe(teamId);
    expect(after.currentRevision).toBe(ws.currentRevision);
    expect(await prisma.collection.count({ where: { id: col.id } })).toBe(1);
    const list = await wsCtl.list(editor);
    expect(list.personal.map((w) => w.id)).not.toContain(ws.id);
    expect(list.team.map((w) => w.id)).toContain(ws.id);
  });

  it('F2-03 negative: VIEWER target and non-member target rejected, workspace stays personal', async () => {
    const ws = await prisma.workspace.create({ data: { name: 'Mine', ownerUserId: viewer.id } });
    expect(await errOf(wsCtl.moveToTeam(viewer, ws.id, { teamId }))).toMatchObject({ status: 403 });
    const ws2 = await prisma.workspace.create({ data: { name: 'M2', ownerUserId: outsider.id } });
    expect(await errOf(wsCtl.moveToTeam(outsider, ws2.id, { teamId }))).toMatchObject({ status: 404 });
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: ws.id } })).ownerUserId).toBe(viewer.id);
  });

  it('F2-03 plan limit: 402 PLAN_LIMIT_EXCEEDED and workspace is not moved', async () => {
    const limit = (await teams.memberUsage(teamId)) && (await (teams as never as { workspaceUsage?: (id: string) => Promise<{ limit: number }> }).workspaceUsage?.(teamId))?.limit;
    const cap = limit ?? 3;
    for (let i = 0; i < cap; i++) await prisma.workspace.create({ data: { name: `t${i}`, ownerTeamId: teamId } });
    const mine = await prisma.workspace.create({ data: { name: 'Mine', ownerUserId: editor.id } });
    expect(await errOf(wsCtl.moveToTeam(editor, mine.id, { teamId }))).toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED', status: 402 });
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: mine.id } })).ownerUserId).toBe(editor.id);
  });

});
