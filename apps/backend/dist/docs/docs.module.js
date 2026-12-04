"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DocsModule = void 0;
const common_1 = require("@nestjs/common");
const docs_controller_1 = require("./docs.controller");
const docs_service_1 = require("./docs.service");
const auth_module_1 = require("../auth/auth.module");
const workspace_module_1 = require("../workspace/workspace.module");
const audit_module_1 = require("../audit/audit.module");
let DocsModule = class DocsModule {
};
exports.DocsModule = DocsModule;
exports.DocsModule = DocsModule = __decorate([
    (0, common_1.Module)({
        imports: [auth_module_1.AuthModule, workspace_module_1.WorkspaceModule, audit_module_1.AuditModule],
        controllers: [docs_controller_1.DocsController, docs_controller_1.DocsPublicController],
        providers: [docs_service_1.DocsService],
    })
], DocsModule);
//# sourceMappingURL=docs.module.js.map