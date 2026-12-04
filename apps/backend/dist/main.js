"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("reflect-metadata");
const core_1 = require("@nestjs/core");
const common_1 = require("@nestjs/common");
const helmet_1 = __importDefault(require("helmet"));
const app_module_1 = require("./app.module");
const global_exception_filter_1 = require("./common/filters/global-exception.filter");
const body_limit_1 = require("./common/body-limit");
const mail_service_1 = require("./mail/mail.service");
const web_origins_1 = require("./common/web-origins");
const deploy_checks_1 = require("./common/deploy-checks");
// Prisma BigInt columns (currentRevision, revision, etc.) can't be JSON.stringify'd
// by default — Express's res.json() throws "Do not know how to serialize a BigInt".
// Polyfill toJSON globally so any BigInt anywhere serializes as a decimal string.
// The desktop client already coerces revisions to strings on its side.
BigInt.prototype.toJSON = function () {
    return this.toString();
};
async function bootstrap() {
    const logger = new common_1.Logger('Bootstrap');
    const app = await core_1.NestFactory.create(app_module_1.AppModule, {
        logger: ['error', 'warn', 'log'],
        bodyParser: true,
        // Raw body required for Stripe webhook signature verification —
        // BillingController reads `req.rawBody` for /api/webhooks/stripe.
        rawBody: true,
    });
    // JSON body limit for chunked sync pushes (express default is 100 kB).
    (0, body_limit_1.configureBodyParsers)(app);
    // Reverse-proxy hops (default 1: nginx/conf.d/volt.conf sets
    // X-Forwarded-For). Needed so per-IP rate limits see the client, not the
    // proxy. TRUST_PROXY_HOPS=2 when a CDN or load balancer sits in front of nginx.
    const hops = (0, deploy_checks_1.trustProxyHops)(process.env);
    app.set('trust proxy', hops);
    logger.log(`   trust proxy hops: ${hops}; session cookie Secure: ${(0, deploy_checks_1.sessionCookieSecure)(process.env)}`);
    // 8b review: the web session cookie needs web and API on one site; warn once.
    for (const w of (0, deploy_checks_1.sameSiteWarnings)(process.env))
        logger.warn(w);
    app.use((0, helmet_1.default)({
        contentSecurityPolicy: false, // Electron app sets its own CSP
    }));
    const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
        .split(',')
        .map((s) => s.trim());
    // The /l link page posts reset / verify forms to its own origin.
    const publicOrigin = originOf((0, mail_service_1.publicUrlFromEnv)(process.env));
    if (publicOrigin && !corsOrigins.includes(publicOrigin))
        corsOrigins.push(publicOrigin);
    // F8-09: credentials only for WEB_ORIGINS (exact); Electron's "null" and
    // CORS_ORIGINS get CORS without credentials.
    app.enableCors((req, cb) => cb(null, (0, web_origins_1.corsOptionsFor)(req.header('origin'), corsOrigins)));
    app.useGlobalPipes(new common_1.ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
    }));
    app.useGlobalFilters(new global_exception_filter_1.GlobalExceptionFilter());
    app.setGlobalPrefix('api', { exclude: ['health', 'l', 'l/app.js', 'l/app.css', 'd/app.css', 'd/:slug'] });
    const port = Number(process.env.PORT ?? 4000);
    await app.listen(port, '0.0.0.0');
    logger.log(`🚀 Volt backend on :${port}`);
    logger.log(`   CORS origins: ${corsOrigins.join(', ')}; web (credentials): ${[...(0, web_origins_1.webOrigins)()].join(', ') || 'none'}`);
}
function originOf(url) {
    try {
        return new URL(url).origin;
    }
    catch {
        return null;
    }
}
bootstrap().catch((err) => {
    console.error('Bootstrap failed:', err);
    process.exit(1);
});
//# sourceMappingURL=main.js.map