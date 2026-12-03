"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.EntitlementsModule = void 0;
const common_1 = require("@nestjs/common");
const entitlement_service_1 = require("./entitlement.service");
/** F8-03: the only place that reads PLANS or Subscription for limits.
 *  Global so team, workspace, sync, billing and org services can inject it
 *  without import cycles (it depends on nothing but prisma). */
let EntitlementsModule = class EntitlementsModule {
};
exports.EntitlementsModule = EntitlementsModule;
exports.EntitlementsModule = EntitlementsModule = __decorate([
    (0, common_1.Global)(),
    (0, common_1.Module)({
        providers: [entitlement_service_1.EntitlementService],
        exports: [entitlement_service_1.EntitlementService],
    })
], EntitlementsModule);
//# sourceMappingURL=entitlements.module.js.map