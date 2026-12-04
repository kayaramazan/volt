// F8-04: tells open desktops that an account's plan state or membership
// changed (SSE `account` event via SyncService.notifyAccountChanged). Called
// after the write commits. SyncService is resolved lazily through ModuleRef:
// importing SyncModule here would close the cycle
// Company -> Sync -> Workspace -> Team -> Company.
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { prisma } from '@volt/db';
import { SyncService } from '../sync/sync.service';
import { SyncStreamService } from '../sync/sync-stream.service';

export type AccountTarget =
  | { userId: string }
  | { organizationId: string }
  | { teamId: string }
  // Workspaces collected before a delete (their team or company row is gone after commit).
  | { workspaceIds: string[] };

type Sink = Pick<SyncService, 'notifyAccountChanged'> & { broadcastWorkspaces?(ids: string[]): number };

@Injectable()
export class AccountNotifier {
  private readonly log = new Logger('AccountNotifier');
  private sync: Sink | null = null;
  private evictSink: Pick<SyncStreamService, 'evictUser'> | null = null;
  private invitee: Pick<SyncStreamService, 'notifyUsers'> | null = null;

  constructor(@Optional() private readonly moduleRef?: ModuleRef) {}

  /** Test seam / direct wiring. */
  static using(sync: Sink): AccountNotifier {
    const n = new AccountNotifier();
    n.sync = sync;
    return n;
  }

  /** Test seam for `notifyInvitee`. */
  static withStreams(streams: Pick<SyncStreamService, 'notifyUsers' | 'evictUser'>): AccountNotifier {
    const n = new AccountNotifier();
    n.invitee = streams;
    n.evictSink = streams;
    return n;
  }

  /** Best effort: a failed broadcast never fails the committed action. */
  async notify(target: AccountTarget): Promise<void> {
    try {
      if (!this.sync && this.moduleRef) {
        const svc = this.moduleRef.get(SyncService, { strict: false });
        const streams = this.moduleRef.get(SyncStreamService, { strict: false });
        this.sync = {
          notifyAccountChanged: (t) => svc.notifyAccountChanged(t),
          broadcastWorkspaces: (ids) => streams.broadcastAccount(ids),
        };
      }
      if ('workspaceIds' in target) this.sync?.broadcastWorkspaces?.(target.workspaceIds);
      else await this.sync?.notifyAccountChanged(target);
    } catch (e) {
      this.log.warn(`account notify failed: ${(e as Error).message}`);
    }
  }

  /**
   * F5-02: a team invite was created or resent. Payload-free `notify` to the
   * invitee's open streams, if the email belongs to an account. Best effort.
   */
  async notifyInvitee(email: string): Promise<void> {
    try {
      const injected = this.invitee;
      if (!this.moduleRef && !injected) return;
      const user = await prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      });
      if (!user) return;
      const streams: Pick<SyncStreamService, 'notifyUsers'> | undefined =
        injected ?? this.moduleRef?.get(SyncStreamService, { strict: false });
      streams?.notifyUsers([user.id]);
    } catch (e) {
      this.log.warn(`invitee notify failed: ${(e as Error).message}`);
    }
  }

  /**
   * F5: a user left or was removed from these teams: close their open streams
   * of the teams' workspaces and drop their presence. Best effort, after commit.
   */
  async evictFromTeams(userId: string, teamIds: string[]): Promise<void> {
    try {
      if (teamIds.length === 0) return;
      const streams: Pick<SyncStreamService, 'evictUser'> | undefined =
        this.evictSink ?? this.moduleRef?.get(SyncStreamService, { strict: false });
      if (!streams) return;
      const ws = await prisma.workspace.findMany({
        where: { ownerTeamId: { in: teamIds } },
        select: { id: true },
      });
      streams.evictUser(userId, ws.map((w) => w.id));
    } catch (e) {
      this.log.warn(`evict failed: ${(e as Error).message}`);
    }
  }
}
