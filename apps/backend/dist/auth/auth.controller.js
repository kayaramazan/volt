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
exports.AuthController = void 0;
exports.clientIp = clientIp;
const common_1 = require("@nestjs/common");
const shared_1 = require("@volt/shared");
const auth_service_1 = require("./auth.service");
const session_guard_1 = require("./session.guard");
const lucia_1 = require("./lucia");
const zod_pipe_1 = require("../common/pipes/zod.pipe");
const app_error_1 = require("../common/app.error");
const web_origins_1 = require("../common/web-origins");
const stripe_client_1 = require("../billing/stripe.client");
const current_user_decorator_1 = require("../common/decorators/current-user.decorator");
let AuthController = class AuthController {
    auth;
    constructor(auth) {
        this.auth = auth;
    }
    async register(input, req) {
        return this.auth.register(input, req ? clientIp(req) : undefined);
    }
    async login(input, res, req) {
        // F8 review #4 (login CSRF): the cookie is issued only to a web Origin,
        // checked before any session exists. Desktop logins get the token only.
        if (input.client === 'web' && !(0, web_origins_1.isWebOrigin)(originOf(req))) {
            throw new app_error_1.AppError('ORIGIN_NOT_ALLOWED', 403);
        }
        const { sessionId, user, deviceId } = await this.auth.login(input, req ? clientIp(req) : undefined);
        if (input.client === 'web') {
            // F8-09: the web keeps only the HttpOnly cookie; no token in the body.
            res.setHeader('Set-Cookie', lucia_1.lucia.createSessionCookie(sessionId).serialize());
            return { user: { id: user.id, email: user.email, name: user.name } };
        }
        return {
            sessionId,
            user: { id: user.id, email: user.email, name: user.name },
            device: deviceId ? { id: deviceId, label: input.device.label } : undefined,
        };
    }
    async logout(req, res) {
        if (req.sessionId) {
            await this.auth.logout(req.sessionId);
        }
        res.setHeader('Set-Cookie', lucia_1.lucia.createBlankSessionCookie().serialize());
    }
    async me(user, req) {
        return this.auth.me(user.id, req.deviceId ?? null);
    }
    async changePassword(user, input) {
        await this.auth.changePassword(user.id, input);
    }
    // ── F2-05: password reset and email verification ──────────
    forgotPassword(input, req) {
        return this.auth.forgotPassword(input.email, clientIp(req));
    }
    resetPassword(input, req) {
        return this.auth.resetPassword(input, clientIp(req));
    }
    async verifyEmail(input, req) {
        await this.auth.verifyEmail(input.token, clientIp(req));
    }
    async resendVerification(user, req) {
        await this.auth.resendVerification(user.id, clientIp(req));
    }
    // ── F8-09: desktop -> web handoff ───────────────────────
    /** Desktop (Bearer): a one-time 60 s link that signs the browser in. */
    async webHandoff(user, input) {
        const token = await this.auth.createWebHandoff(user.id, user.email);
        if (!token)
            throw new app_error_1.AppError('RATE_LIMITED', 429);
        const to = input.to ?? '/account/';
        // 8b review: in the fragment, which never reaches a server log or a Referer.
        const url = `${(0, stripe_client_1.webAppUrl)()}/account/handoff/#token=${encodeURIComponent(token)}&to=${encodeURIComponent(to)}`;
        return { url, expiresInSeconds: 60 };
    }
    /** Web landing page: exchanges the token for the session cookie. WEB_ORIGINS only. */
    async exchangeWebHandoff(input, req, res) {
        if (!(0, web_origins_1.isWebOrigin)(originOf(req))) {
            throw new app_error_1.AppError('TOKEN_INVALID', 403);
        }
        const { sessionId, user } = await this.auth.exchangeWebHandoff(input.token);
        res.setHeader('Set-Cookie', lucia_1.lucia.createSessionCookie(sessionId).serialize());
        return { user: { id: user.id, email: user.email, name: user.name } };
    }
    async revokeDevice(user, id) {
        await this.auth.revokeDevice(user.id, id);
    }
};
exports.AuthController = AuthController;
__decorate([
    (0, common_1.Post)('register'),
    (0, common_1.HttpCode)(201),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.RegisterInput))),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "register", null);
__decorate([
    (0, common_1.Post)('login'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.LoginInput))),
    __param(1, (0, common_1.Res)({ passthrough: true })),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "login", null);
__decorate([
    (0, common_1.Post)('logout'),
    (0, common_1.HttpCode)(204),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "logout", null);
__decorate([
    (0, common_1.Get)('me'),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "me", null);
__decorate([
    (0, common_1.Post)('change-password'),
    (0, common_1.HttpCode)(204),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.ChangePasswordInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "changePassword", null);
__decorate([
    (0, common_1.Post)('forgot-password'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.ForgotPasswordInput))),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "forgotPassword", null);
__decorate([
    (0, common_1.Post)('reset-password'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.ResetPasswordInput))),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "resetPassword", null);
__decorate([
    (0, common_1.Post)('verify-email'),
    (0, common_1.HttpCode)(204),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.VerifyEmailInput))),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "verifyEmail", null);
__decorate([
    (0, common_1.Post)('resend-verification'),
    (0, common_1.HttpCode)(204),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "resendVerification", null);
__decorate([
    (0, common_1.Post)('web-handoff'),
    (0, common_1.HttpCode)(200),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.WebHandoffInput))),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "webHandoff", null);
__decorate([
    (0, common_1.Post)('web-handoff/exchange'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)(new zod_pipe_1.ZodValidationPipe(shared_1.WebHandoffExchangeInput))),
    __param(1, (0, common_1.Req)()),
    __param(2, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "exchangeWebHandoff", null);
__decorate([
    (0, common_1.Delete)('devices/:id'),
    (0, common_1.HttpCode)(204),
    (0, common_1.UseGuards)(session_guard_1.SessionGuard),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('id', common_1.ParseUUIDPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "revokeDevice", null);
exports.AuthController = AuthController = __decorate([
    (0, common_1.Controller)('auth'),
    __metadata("design:paramtypes", [auth_service_1.AuthService])
], AuthController);
/** Client IP as resolved by express (`trust proxy` is set in main.ts). */
function clientIp(req) {
    return req.ip ?? req.socket?.remoteAddress ?? 'unknown';
}
function originOf(req) {
    const origin = req?.headers?.origin;
    return typeof origin === 'string' ? origin : undefined;
}
//# sourceMappingURL=auth.controller.js.map