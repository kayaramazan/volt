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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AccountBillingController = exports.RefreshBody = exports.SeatsBody = exports.CheckoutBody = void 0;
const common_1 = require("@nestjs/common");
const zod_1 = require("zod");
const session_guard_1 = require("../auth/session.guard");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
const zod_pipe_1 = require("../common/pipes/zod.pipe");
const account_billing_service_1 = require("./account-billing.service");
exports.CheckoutBody = zod_1.z.object({
    plan: zod_1.z.enum(['PRO', 'BUSINESS']),
    interval: zod_1.z.enum(['MONTH', 'YEAR']),
    seats: zod_1.z.number().int().min(1).max(10_000).optional(),
});
exports.SeatsBody = zod_1.z.object({ quantity: zod_1.z.number().int().min(1).max(10_000) });
exports.RefreshBody = zod_1.z.object({ sessionId: zod_1.z.string().min(1).max(255).optional() }).default({});
/**
 * F8-02 / F8-09 billing accounts: `kind` is `user` (id `me`) or `org`.
 * Owners manage, company admins read, company members get 403.
 */
let AccountBillingController = class AccountBillingController {
    billing;
    constructor(billing) {
        this.billing = billing;
    }
    startTrial(user) {
        return this.billing.startUserTrial(user.id);
    }
    status(user, kind, id) {
        return this.billing.status(user.id, kind, id);
    }
    checkout(user, kind, id, body) {
        return this.billing.checkout(user, kind, id, body);
    }
    portal(user, kind, id) {
        return this.billing.portal(user.id, kind, id);
    }
    seats(user, kind, id, body) {
        return this.billing.setSeats(user.id, kind, id, body.quantity);
    }
    refresh(user, kind, id, body) {
        return this.billing.refresh(user.id, kind, id, body?.sessionId);
    }
};
exports.AccountBillingController = AccountBillingController;
__decorate([
    (0, common_1.Post)('user/me/trial'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AccountBillingController.prototype, "startTrial", null);
__decorate([
    (0, common_1.Get)(':kind/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('kind')),
    __param(2, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], AccountBillingController.prototype, "status", null);
__decorate([
    (0, common_1.Post)(':kind/:id/checkout'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('kind')),
    __param(2, (0, common_1.Param)('id')),
    __param(3, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.CheckoutBody))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, void 0]),
    __metadata("design:returntype", void 0)
], AccountBillingController.prototype, "checkout", null);
__decorate([
    (0, common_1.Post)(':kind/:id/portal'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('kind')),
    __param(2, (0, common_1.Param)('id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], AccountBillingController.prototype, "portal", null);
__decorate([
    (0, common_1.Post)(':kind/:id/seats'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('kind')),
    __param(2, (0, common_1.Param)('id')),
    __param(3, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.SeatsBody))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, void 0]),
    __metadata("design:returntype", void 0)
], AccountBillingController.prototype, "seats", null);
__decorate([
    (0, common_1.Post)(':kind/:id/refresh'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('kind')),
    __param(2, (0, common_1.Param)('id')),
    __param(3, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.RefreshBody))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, void 0]),
    __metadata("design:returntype", void 0)
], AccountBillingController.prototype, "refresh", null);
exports.AccountBillingController = AccountBillingController = __decorate([
    (0, common_1.Controller)('billing'),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __metadata("design:paramtypes", [account_billing_service_1.AccountBillingService])
], AccountBillingController);
//# sourceMappingURL=account-billing.controller.js.map