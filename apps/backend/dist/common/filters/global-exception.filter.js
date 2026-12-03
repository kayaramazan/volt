"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var GlobalExceptionFilter_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.GlobalExceptionFilter = void 0;
exports.isStripeUnavailable = isStripeUnavailable;
const common_1 = require("@nestjs/common");
const zod_1 = require("zod");
const db_1 = require("@volt/db");
const shared_1 = require("@volt/shared");
const app_error_1 = require("../app.error");
const STRIPE_UNAVAILABLE = new Set(['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError']);
/** Stripe SDK errors carry their class name in `type` (no instanceof: the
 *  client is faked in tests and loaded through `require`). */
function isStripeUnavailable(e) {
    const t = e?.type;
    return typeof t === 'string' && STRIPE_UNAVAILABLE.has(t);
}
/** instanceof fails when two zod copies are loaded (e.g. shared's zod vs the
 *  backend's under vitest), so match on shape too. */
function isZodError(e) {
    if (e instanceof zod_1.ZodError)
        return true;
    const z = e;
    return !!z && z.name === 'ZodError' && Array.isArray(z.issues);
}
let GlobalExceptionFilter = GlobalExceptionFilter_1 = class GlobalExceptionFilter {
    logger = new common_1.Logger(GlobalExceptionFilter_1.name);
    catch(exception, host) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse();
        const request = ctx.getRequest();
        const { status, body, extra } = this.toResponse(exception);
        if (status >= 500) {
            this.logger.error(`${request.method} ${request.url} → ${status}`, exception instanceof Error ? exception.stack : String(exception));
        }
        // For conflict responses, attach extra fields at the top level
        // so the client can read currentRevision without nesting.
        if (extra) {
            response.status(status).json({ ...body, ...extra });
        }
        else {
            response.status(status).json(body);
        }
    }
    toResponse(exception) {
        if (isZodError(exception)) {
            return {
                status: 400,
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        message: 'Invalid input.',
                        details: exception.errors,
                    },
                },
            };
        }
        if (exception instanceof app_error_1.AppError) {
            return {
                status: exception.status,
                body: { error: { code: exception.code, message: exception.message } },
                extra: exception.extra,
            };
        }
        if (exception instanceof db_1.Prisma.PrismaClientKnownRequestError) {
            if (exception.code === 'P2025') {
                return {
                    status: 404,
                    body: { error: { code: 'NOT_FOUND', message: 'Resource not found.' } },
                };
            }
            if (exception.code === 'P2002') {
                return {
                    status: 409,
                    body: {
                        error: {
                            code: 'DUPLICATE',
                            message: 'Resource already exists.',
                            details: exception.meta,
                        },
                    },
                };
            }
        }
        if (exception instanceof common_1.HttpException) {
            const status = exception.getStatus();
            const resp = exception.getResponse();
            const message = typeof resp === 'string'
                ? resp
                : resp.message ?? exception.message;
            return {
                status,
                body: { error: { code: `HTTP_${status}`, message } },
            };
        }
        // F8 review #10: Stripe unreachable or failing is a 503 the web and the
        // desktop can retry, not a 500. A failed webhook is retried by Stripe.
        if (isStripeUnavailable(exception)) {
            return {
                status: 503,
                body: { error: { code: 'BILLING_UNAVAILABLE', message: shared_1.ERROR_MESSAGES_EN.BILLING_UNAVAILABLE } },
            };
        }
        // body-parser rejects bodies over the JSON limit before any handler runs.
        if (exception?.type === 'entity.too.large') {
            return {
                status: 413,
                body: {
                    error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large.' },
                },
            };
        }
        return {
            status: 500,
            body: { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } },
        };
    }
};
exports.GlobalExceptionFilter = GlobalExceptionFilter;
exports.GlobalExceptionFilter = GlobalExceptionFilter = GlobalExceptionFilter_1 = __decorate([
    (0, common_1.Catch)()
], GlobalExceptionFilter);
//# sourceMappingURL=global-exception.filter.js.map