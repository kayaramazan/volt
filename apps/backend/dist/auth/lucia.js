"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.lucia = void 0;
const lucia_1 = require("lucia");
const adapter_prisma_1 = require("@lucia-auth/adapter-prisma");
const db_1 = require("@volt/db");
const deploy_checks_1 = require("../common/deploy-checks");
const adapter = new adapter_prisma_1.PrismaAdapter(db_1.prisma.session, db_1.prisma.user);
exports.lucia = new lucia_1.Lucia(adapter, {
    // 30-day sliding expiry; refreshed on every sync request.
    sessionExpiresIn: new lucia_1.TimeSpan(30, 'd'),
    sessionCookie: {
        name: 'volt_session',
        expires: false,
        // F8-09: HttpOnly (Lucia default), host-only on the API host, Lax, and
        // only sent to /api. SessionGuard honours it only with a WEB_ORIGINS Origin.
        attributes: {
            // 8b review: https web origin or API, or production (common/deploy-checks.ts).
            secure: (0, deploy_checks_1.sessionCookieSecure)(process.env),
            sameSite: 'lax',
            path: '/api',
        },
    },
    getUserAttributes: (attrs) => ({
        email: attrs.email,
        name: attrs.name,
        active: attrs.active,
        emailVerifiedAt: attrs.emailVerifiedAt,
    }),
    getSessionAttributes: (attrs) => ({
        deviceId: attrs.deviceId,
    }),
});
//# sourceMappingURL=lucia.js.map