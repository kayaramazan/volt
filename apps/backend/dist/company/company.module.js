"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CompanyModule = void 0;
const common_1 = require("@nestjs/common");
const auth_module_1 = require("../auth/auth.module");
const audit_service_1 = require("../audit/audit.service");
const company_controller_1 = require("./company.controller");
const company_service_1 = require("./company.service");
const account_notifier_1 = require("./account-notifier");
/** F8-01 companies. Depends on nothing team-related, so TeamModule and
 *  BillingModule can import it without a cycle. AuditService is stateless
 *  (global prisma); providing it here avoids AuditModule's TeamModule import. */
let CompanyModule = class CompanyModule {
};
exports.CompanyModule = CompanyModule;
exports.CompanyModule = CompanyModule = __decorate([
    (0, common_1.Module)({
        imports: [auth_module_1.AuthModule],
        controllers: [company_controller_1.CompanyController],
        providers: [company_service_1.CompanyService, audit_service_1.AuditService, account_notifier_1.AccountNotifier],
        exports: [company_service_1.CompanyService, account_notifier_1.AccountNotifier],
    })
], CompanyModule);
//# sourceMappingURL=company.module.js.map