"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SyncModule = void 0;
const common_1 = require("@nestjs/common");
const sync_controller_1 = require("./sync.controller");
const sync_service_1 = require("./sync.service");
const fork_service_1 = require("./fork.service");
const change_history_service_1 = require("./change-history.service");
const sync_stream_service_1 = require("./sync-stream.service");
const auth_module_1 = require("../auth/auth.module");
const workspace_module_1 = require("../workspace/workspace.module");
let SyncModule = class SyncModule {
};
exports.SyncModule = SyncModule;
exports.SyncModule = SyncModule = __decorate([
    (0, common_1.Module)({
        imports: [auth_module_1.AuthModule, workspace_module_1.WorkspaceModule],
        controllers: [sync_controller_1.SyncController],
        providers: [sync_service_1.SyncService, sync_stream_service_1.SyncStreamService, change_history_service_1.ChangeHistoryService, fork_service_1.ForkService],
        exports: [sync_service_1.SyncService, sync_stream_service_1.SyncStreamService],
    })
], SyncModule);
//# sourceMappingURL=sync.module.js.map