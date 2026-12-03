"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VerifyEmailInput = exports.ResetPasswordOutput = exports.ResetPasswordInput = exports.ForgotPasswordOutput = exports.ForgotPasswordInput = exports.AuthToken = exports.AUTH_TOKEN_PATTERN = exports.MeOutput = exports.DeviceSummary = exports.TeamSummary = exports.LoginOutput = exports.ChangePasswordInput = exports.WebHandoffExchangeInput = exports.WebHandoffInput = exports.LoginInput = exports.RegisterInput = void 0;
const zod_1 = require("zod");
// ─────────────────────────────────────────────────────────
// Auth & registration
// ─────────────────────────────────────────────────────────
exports.RegisterInput = zod_1.z.object({
    email: zod_1.z.string().email('Please enter a valid email'),
    name: zod_1.z.string().min(1).max(120),
    password: zod_1.z.string().min(8, 'Password must be at least 8 characters'),
});
exports.LoginInput = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(1),
    // Used to create / identify a Device record on the backend.
    device: zod_1.z.object({
        label: zod_1.z.string().min(1).max(120),
        platform: zod_1.z.enum(['macos', 'windows', 'linux']),
        appVersion: zod_1.z.string().min(1).max(40),
    }).optional(),
    // F8-09: 'web' sets an HttpOnly cookie and leaves the token out of the body.
    client: zod_1.z.enum(['desktop', 'web']).optional(),
});
// F8-09: desktop -> web sign-in. `to` is a path in the web account area.
exports.WebHandoffInput = zod_1.z.object({
    to: zod_1.z.string().regex(/^\/account\/[A-Za-z0-9/_-]*$/).max(200).optional(),
});
exports.WebHandoffExchangeInput = zod_1.z.object({ token: zod_1.z.string().min(20).max(200) });
exports.ChangePasswordInput = zod_1.z.object({
    currentPassword: zod_1.z.string().min(1),
    newPassword: zod_1.z.string().min(8),
});
exports.LoginOutput = zod_1.z.object({
    sessionId: zod_1.z.string(),
    user: zod_1.z.object({
        id: zod_1.z.string().uuid(),
        email: zod_1.z.string().email(),
        name: zod_1.z.string(),
    }),
    device: zod_1.z.object({
        id: zod_1.z.string().uuid(),
        label: zod_1.z.string(),
    }).optional(),
});
exports.TeamSummary = zod_1.z.object({
    id: zod_1.z.string().uuid(),
    name: zod_1.z.string(),
    role: zod_1.z.enum(['OWNER', 'EDITOR', 'VIEWER']),
});
exports.DeviceSummary = zod_1.z.object({
    id: zod_1.z.string().uuid(),
    label: zod_1.z.string(),
    // 'web' = a browser session of the web account area (F8-09).
    platform: zod_1.z.enum(['macos', 'windows', 'linux', 'web']),
    appVersion: zod_1.z.string(),
    lastSeenAt: zod_1.z.string().datetime(),
    current: zod_1.z.boolean(),
});
exports.MeOutput = zod_1.z.object({
    id: zod_1.z.string().uuid(),
    email: zod_1.z.string().email(),
    name: zod_1.z.string(),
    teams: zod_1.z.array(exports.TeamSummary),
    devices: zod_1.z.array(exports.DeviceSummary),
    // F2-05. Optional so older servers still parse; new servers always send both.
    emailVerified: zod_1.z.boolean().optional(),
    // True only when the server sends real email (SMTP). False: no verification
    // gate, no banner, invites are shared by link.
    mailConfigured: zod_1.z.boolean().optional(),
});
// ─────────────────────────────────────────────────────────
// Password reset and email verification (F2-05)
// ─────────────────────────────────────────────────────────
/** Raw reset / verification token: 32 random bytes, base64url (43 chars). */
exports.AUTH_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
exports.AuthToken = zod_1.z.string().regex(exports.AUTH_TOKEN_PATTERN);
exports.ForgotPasswordInput = zod_1.z.object({
    email: zod_1.z.string().email().max(320),
});
/** Always returned, whether or not the account exists. */
exports.ForgotPasswordOutput = zod_1.z.object({ mailConfigured: zod_1.z.boolean() });
exports.ResetPasswordInput = zod_1.z.object({
    token: exports.AuthToken,
    password: zod_1.z.string().min(8, 'Password must be at least 8 characters').max(256),
});
/** The account's email, so the client can prefill sign-in and drop its own
 *  session when it belongs to the same user. */
exports.ResetPasswordOutput = zod_1.z.object({ email: zod_1.z.string() });
exports.VerifyEmailInput = zod_1.z.object({ token: exports.AuthToken });
//# sourceMappingURL=auth.js.map