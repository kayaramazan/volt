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
exports.CollabController = void 0;
const common_1 = require("@nestjs/common");
const shared_1 = require("@volt/shared");
const zod_1 = require("zod");
const collab_service_1 = require("./collab.service");
const session_guard_1 = require("../auth/session.guard");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
const validate422_pipe_1 = require("./validate422.pipe");
/** F5-01 comments. Authorization is in CollabService (role, plan, author checks). */
let CollabController = class CollabController {
    collab;
    constructor(collab) {
        this.collab = collab;
    }
    list(user, q) {
        return this.collab.list(user.id, q);
    }
    create(user, input) {
        return this.collab.create(user.id, input);
    }
    edit(user, id, input) {
        return this.collab.edit(user.id, id, input.body);
    }
    remove(user, id) {
        return this.collab.remove(user.id, id);
    }
    members(user, q) {
        return this.collab.members(user.id, q.workspaceId);
    }
};
exports.CollabController = CollabController;
__decorate([
    (0, common_1.Get)('comments'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)(new validate422_pipe_1.Validate422(shared_1.ListCommentsInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CollabController.prototype, "list", null);
__decorate([
    (0, common_1.Post)('comments'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new validate422_pipe_1.Validate422(shared_1.CreateCommentInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CollabController.prototype, "create", null);
__decorate([
    (0, common_1.Patch)('comments/:id'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __param(2, (0, common_1.Body)(new validate422_pipe_1.Validate422(shared_1.EditCommentInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, Object]),
    __metadata("design:returntype", void 0)
], CollabController.prototype, "edit", null);
__decorate([
    (0, common_1.Delete)('comments/:id'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], CollabController.prototype, "remove", null);
__decorate([
    (0, common_1.Get)('members'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)(new validate422_pipe_1.Validate422(zod_1.z.object({ workspaceId: zod_1.z.string().uuid() })))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], CollabController.prototype, "members", null);
exports.CollabController = CollabController = __decorate([
    (0, common_1.Controller)('collab'),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __metadata("design:paramtypes", [collab_service_1.CollabService])
], CollabController);
//# sourceMappingURL=collab.controller.js.map