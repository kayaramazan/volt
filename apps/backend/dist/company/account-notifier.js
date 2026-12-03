"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var AccountNotifier_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AccountNotifier = void 0;
// F8-04: tells open desktops that an account's plan state or membership
// changed (SSE `account` event via SyncService.notifyAccountChanged). Called
// after the write commits. SyncService is resolved lazily through ModuleRef:
// importing SyncModule here would close the cycle
// Company -> Sync -> Workspace -> Team -> Company.
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const sync_service_1 = require("../sync/sync.service");
const sync_stream_service_1 = require("../sync/sync-stream.service");
let AccountNotifier = AccountNotifier_1 = class AccountNotifier {
    moduleRef;
    log = new common_1.Logger('AccountNotifier');
    sync = null;
    constructor(moduleRef) {
        this.moduleRef = moduleRef;
    }
    /** Test seam / direct wiring. */
    static using(sync) {
        const n = new AccountNotifier_1();
        n.sync = sync;
        return n;
    }
    /** Best effort: a failed broadcast never fails the committed action. */
    async notify(target) {
        try {
            if (!this.sync && this.moduleRef) {
                const svc = this.moduleRef.get(sync_service_1.SyncService, { strict: false });
                const streams = this.moduleRef.get(sync_stream_service_1.SyncStreamService, { strict: false });
                this.sync = {
                    notifyAccountChanged: (t) => svc.notifyAccountChanged(t),
                    broadcastWorkspaces: (ids) => streams.broadcastAccount(ids),
                };
            }
            if ('workspaceIds' in target)
                this.sync?.broadcastWorkspaces?.(target.workspaceIds);
            else
                await this.sync?.notifyAccountChanged(target);
        }
        catch (e) {
            this.log.warn(`account notify failed: ${e.message}`);
        }
    }
};
exports.AccountNotifier = AccountNotifier;
exports.AccountNotifier = AccountNotifier = AccountNotifier_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [core_1.ModuleRef])
], AccountNotifier);
//# sourceMappingURL=account-notifier.js.map