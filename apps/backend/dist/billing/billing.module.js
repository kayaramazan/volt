"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BillingModule = void 0;
const common_1 = require("@nestjs/common");
const auth_module_1 = require("../auth/auth.module");
const team_module_1 = require("../team/team.module");
const audit_module_1 = require("../audit/audit.module");
const company_module_1 = require("../company/company.module");
const billing_controller_1 = require("./billing.controller");
const billing_service_1 = require("./billing.service");
const account_billing_controller_1 = require("./account-billing.controller");
const account_billing_service_1 = require("./account-billing.service");
let BillingModule = class BillingModule {
};
exports.BillingModule = BillingModule;
exports.BillingModule = BillingModule = __decorate([
    (0, common_1.Module)({
        imports: [auth_module_1.AuthModule, team_module_1.TeamModule, audit_module_1.AuditModule, company_module_1.CompanyModule],
        controllers: [billing_controller_1.BillingController, account_billing_controller_1.AccountBillingController],
        providers: [
            billing_service_1.BillingService,
            account_billing_service_1.AccountBillingService,
        ],
        exports: [billing_service_1.BillingService, account_billing_service_1.AccountBillingService],
    })
], BillingModule);
//# sourceMappingURL=billing.module.js.map