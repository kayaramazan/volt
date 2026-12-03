// F8-04: tells open desktops that an account's plan state or membership
// changed (SSE `account` event via SyncService.notifyAccountChanged). Called
// after the write commits. SyncService is resolved lazily through ModuleRef:
// importing SyncModule here would close the cycle
// Company -> Sync -> Workspace -> Team -> Company.
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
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

  constructor(@Optional() private readonly moduleRef?: ModuleRef) {}

  /** Test seam / direct wiring. */
  static using(sync: Sink): AccountNotifier {
    const n = new AccountNotifier();
    n.sync = sync;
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
}
