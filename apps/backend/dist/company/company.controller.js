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
exports.CompanyController = exports.AddTeamMemberInput = exports.TransferInput = exports.SetOrgRoleInput = exports.CompanyInviteBody = exports.RenameInput = exports.CreateCompanyInput = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("@volt/db");
const zod_1 = require("zod");
const session_guard_1 = require("../auth/session.guard");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
const zod_pipe_1 = require("../common/pipes/zod.pipe");
const audit_service_1 = require("../audit/audit.service");
const app_error_1 = require("../common/app.error");
const entitlement_service_1 = require("../entitlements/entitlement.service");
const company_service_1 = require("./company.service");
const Name = zod_1.z.string().trim().min(1).max(120);
exports.CreateCompanyInput = zod_1.z.object({ name: Name });
exports.RenameInput = zod_1.z.object({ name: Name });
exports.CompanyInviteBody = zod_1.z.object({
    email: zod_1.z.string().trim().email(),
    orgRole: zod_1.z.enum(['MEMBER', 'ADMIN']).optional(),
    teamId: zod_1.z.string().uuid().optional(),
    teamRole: zod_1.z.enum(['EDITOR', 'VIEWER']).optional(),
});
exports.SetOrgRoleInput = zod_1.z.object({ role: zod_1.z.enum(['MEMBER', 'ADMIN']) });
exports.TransferInput = zod_1.z.object({ newOwnerId: zod_1.z.string().uuid() });
exports.AddTeamMemberInput = zod_1.z.object({
    userId: zod_1.z.string().uuid(),
    role: zod_1.z.enum(['OWNER', 'EDITOR', 'VIEWER']).default('EDITOR'),
});
/** F8-01/F8-05/F8-09 company endpoints (web account area). */
let CompanyController = class CompanyController {
    companies;
    audit;
    entitlements;
    constructor(companies, audit, entitlements) {
        this.companies = companies;
        this.audit = audit;
        this.entitlements = entitlements;
    }
    account(user) {
        return this.companies.account(user);
    }
    create(user, body) {
        return this.companies.create(user.id, body.name);
    }
    // Invite links carry a 32-char code, not a uuid, so they live outside /orgs/:id.
    previewInvite(user, code) {
        return this.companies.previewInvite(user.id, code, user.email);
    }
    acceptInvite(user, code) {
        return this.companies.acceptInvite(user.id, code, user.email);
    }
    overview(user, id) {
        return this.companies.overview(user.id, id);
    }
    rename(user, id, body) {
        return this.companies.rename(user.id, id, body.name);
    }
    remove(user, id) {
        return this.companies.remove(user.id, id);
    }
    transfer(user, id, body) {
        return this.companies.transferOwnership(user.id, id, body.newOwnerId);
    }
    leave(user, id) {
        return this.companies.leave(user.id, id);
    }
    members(user, id, cursor) {
        return this.companies.members(user.id, id, cursor);
    }
    setRole(user, id, userId, body) {
        return this.companies.setRole(user.id, id, userId, body.role);
    }
    removeMember(user, id, userId) {
        return this.companies.removeMember(user.id, id, userId);
    }
    invites(user, id, cursor) {
        return this.companies.invites(user.id, id, cursor);
    }
    invite(user, id, body) {
        return this.companies.invite(user.id, id, body);
    }
    resend(user, id, inviteId) {
        return this.companies.resendInvite(user.id, id, inviteId);
    }
    revoke(user, id, inviteId) {
        return this.companies.revokeInvite(user.id, id, inviteId);
    }
    teams(user, id) {
        return this.companies.teams(user.id, id);
    }
    createTeam(user, id, body) {
        return this.companies.createTeam(user.id, id, body.name);
    }
    teamDetail(user, id, teamId) {
        return this.companies.teamDetail(user.id, id, teamId);
    }
    renameTeam(user, id, teamId, body) {
        return this.companies.renameTeam(user.id, id, teamId, body.name);
    }
    deleteTeam(user, id, teamId) {
        return this.companies.deleteTeam(user.id, id, teamId);
    }
    addTeamMember(user, id, teamId, body) {
        return this.companies.addTeamMember(user.id, id, teamId, body.userId, body.role);
    }
    removeTeamMember(user, id, teamId, userId) {
        return this.companies.removeTeamMember(user.id, id, teamId, userId);
    }
    /** F8-08: owners and admins, only on a plan with the audit log; 50 per page. */
    async auditLog(user, id, cursor) {
        await this.companies.assertRole(user.id, id, ['OWNER', 'ADMIN']);
        if (!this.entitlements.hasFeature(await this.entitlements.forOrg(db_1.prisma, id), 'auditLog')) {
            throw new app_error_1.AppError('PLAN_FEATURE_UNAVAILABLE', 403);
        }
        return this.audit.listOrg(id, cursor);
    }
};
exports.CompanyController = CompanyController;
__decorate([
    (0, common_1.Get)('me/account'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "account", null);
__decorate([
    (0, common_1.Post)('orgs'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.CreateCompanyInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "create", null);
__decorate([
    (0, common_1.Get)('org-invites/:code'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('code')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "previewInvite", null);
__decorate([
    (0, common_1.Post)('org-invites/:code/accept'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('code')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "acceptInvite", null);
__decorate([
    (0, common_1.Get)('orgs/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "overview", null);
__decorate([
    (0, common_1.Patch)('orgs/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.RenameInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "rename", null);
__decorate([
    (0, common_1.Delete)('orgs/:id'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "remove", null);
__decorate([
    (0, common_1.Post)('orgs/:id/transfer-ownership'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.TransferInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "transfer", null);
__decorate([
    (0, common_1.Post)('orgs/:id/leave'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "leave", null);
__decorate([
    (0, common_1.Get)('orgs/:id/members'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)('cursor')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "members", null);
__decorate([
    (0, common_1.Patch)('orgs/:id/members/:userId'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('userId', common_1.ParseUUIDPipe)),
    __param(3, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.SetOrgRoleInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "setRole", null);
__decorate([
    (0, common_1.Delete)('orgs/:id/members/:userId'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('userId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "removeMember", null);
__decorate([
    (0, common_1.Get)('orgs/:id/invites'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)('cursor')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "invites", null);
__decorate([
    (0, common_1.Post)('orgs/:id/invites'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.CompanyInviteBody))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, void 0]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "invite", null);
__decorate([
    (0, common_1.Post)('orgs/:id/invites/:inviteId/resend'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('inviteId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "resend", null);
__decorate([
    (0, common_1.Delete)('orgs/:id/invites/:inviteId'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('inviteId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "revoke", null);
__decorate([
    (0, common_1.Get)('orgs/:id/teams'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "teams", null);
__decorate([
    (0, common_1.Post)('orgs/:id/teams'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.CreateCompanyInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "createTeam", null);
__decorate([
    (0, common_1.Get)('orgs/:id/teams/:teamId'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('teamId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "teamDetail", null);
__decorate([
    (0, common_1.Patch)('orgs/:id/teams/:teamId'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('teamId', common_1.ParseUUIDPipe)),
    __param(3, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.RenameInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, Object]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "renameTeam", null);
__decorate([
    (0, common_1.Delete)('orgs/:id/teams/:teamId'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('teamId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "deleteTeam", null);
__decorate([
    (0, common_1.Post)('orgs/:id/teams/:teamId/members'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('teamId', common_1.ParseUUIDPipe)),
    __param(3, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(exports.AddTeamMemberInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, void 0]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "addTeamMember", null);
__decorate([
    (0, common_1.Delete)('orgs/:id/teams/:teamId/members/:userId'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Param)('teamId', common_1.ParseUUIDPipe)),
    __param(3, (0, common_1.Param)('userId', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String]),
    __metadata("design:returntype", void 0)
], CompanyController.prototype, "removeTeamMember", null);
__decorate([
    (0, common_1.Get)('orgs/:id/audit-log'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Query)('cursor')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", Promise)
], CompanyController.prototype, "auditLog", null);
exports.CompanyController = CompanyController = __decorate([
    (0, common_1.Controller)(),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __metadata("design:paramtypes", [company_service_1.CompanyService,
        audit_service_1.AuditService,
        entitlement_service_1.EntitlementService])
], CompanyController);
//# sourceMappingURL=company.controller.js.map