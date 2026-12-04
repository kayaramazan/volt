"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppModule = void 0;
const common_1 = require("@nestjs/common");
const auth_module_1 = require("./auth/auth.module");
const user_module_1 = require("./user/user.module");
const team_module_1 = require("./team/team.module");
const workspace_module_1 = require("./workspace/workspace.module");
const sync_module_1 = require("./sync/sync.module");
const trpc_module_1 = require("./trpc/trpc.module");
const audit_module_1 = require("./audit/audit.module");
const billing_module_1 = require("./billing/billing.module");
const health_controller_1 = require("./common/health.controller");
const link_page_controller_1 = require("./common/link-page.controller");
const mail_module_1 = require("./mail/mail.module");
const entitlements_module_1 = require("./entitlements/entitlements.module");
const company_module_1 = require("./company/company.module");
const collab_module_1 = require("./collab/collab.module");
const notifications_module_1 = require("./notifications/notifications.module");
const docs_module_1 = require("./docs/docs.module");
let AppModule = class AppModule {
};
exports.AppModule = AppModule;
exports.AppModule = AppModule = __decorate([
    (0, common_1.Module)({
        imports: [
            mail_module_1.MailModule,
            entitlements_module_1.EntitlementsModule,
            auth_module_1.AuthModule,
            user_module_1.UserModule,
            team_module_1.TeamModule,
            workspace_module_1.WorkspaceModule,
            sync_module_1.SyncModule,
            trpc_module_1.TrpcModule,
            audit_module_1.AuditModule,
            billing_module_1.BillingModule,
            company_module_1.CompanyModule,
            collab_module_1.CollabModule,
            notifications_module_1.NotificationsModule,
            docs_module_1.DocsModule,
        ],
        controllers: [health_controller_1.HealthController, link_page_controller_1.LinkPageController],
    })
], AppModule);
//# sourceMappingURL=app.module.js.map