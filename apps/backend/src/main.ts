import { googleConfigFromEnv, googleWarnings } from './auth/google';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import type { Request } from 'express';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { configureBodyParsers } from './common/body-limit';
import { publicUrlFromEnv } from './mail/mail.service';
import { corsOptionsFor, webOrigins } from './common/web-origins';
import { billingWarnings, sameSiteWarnings, sessionCookieSecure, trustProxyHops } from './common/deploy-checks';

// Prisma BigInt columns (currentRevision, revision, etc.) can't be JSON.stringify'd
// by default — Express's res.json() throws "Do not know how to serialize a BigInt".
// Polyfill toJSON globally so any BigInt anywhere serializes as a decimal string.
// The desktop client already coerces revisions to strings on its side.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function () {
  return this.toString();
};

async function bootstrap() {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log'],
    bodyParser: true,
    // Raw body required for Polar webhook signature verification —
    // BillingController reads `req.rawBody` for /api/webhooks/polar.
    rawBody: true,
  });
  // JSON body limit for chunked sync pushes (express default is 100 kB).
  configureBodyParsers(app);
  // Reverse-proxy hops (default 1: nginx/conf.d/volt.conf sets
  // X-Forwarded-For). Needed so per-IP rate limits see the client, not the
  // proxy. TRUST_PROXY_HOPS=2 when a CDN or load balancer sits in front of nginx.
  const hops = trustProxyHops(process.env);
  app.set('trust proxy', hops);
  logger.log(`   trust proxy hops: ${hops}; session cookie Secure: ${sessionCookieSecure(process.env)}`);
  // 8b review: the web session cookie needs web and API on one site; warn once.
  for (const w of sameSiteWarnings(process.env)) logger.warn(w);
  // Billing: say once whether it is on and what is still missing.
  if (process.env.POLAR_ACCESS_TOKEN) {
    logger.log(`   billing: Polar (${process.env.POLAR_SERVER === 'sandbox' ? 'sandbox' : 'production'})`);
  } else {
    logger.log('   billing: off (POLAR_ACCESS_TOKEN is not set)');
  }
  for (const w of billingWarnings(process.env)) logger.warn(w);
  logger.log(`   Google sign-in: ${googleConfigFromEnv(process.env) ? 'on' : 'off'}`);
  for (const w of googleWarnings(process.env)) logger.warn(w);

  app.use(
    helmet({
      contentSecurityPolicy: false, // Electron app sets its own CSP
    }),
  );

  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim());
  // The /l link page posts reset / verify forms to its own origin.
  const publicOrigin = originOf(publicUrlFromEnv(process.env));
  if (publicOrigin && !corsOrigins.includes(publicOrigin)) corsOrigins.push(publicOrigin);

  // F8-09: credentials only for WEB_ORIGINS (exact); Electron's "null" and
  // CORS_ORIGINS get CORS without credentials.
  app.enableCors((req: Request, cb: (err: Error | null, o: CorsOptions) => void) =>
    cb(null, corsOptionsFor(req.header('origin'), corsOrigins)),
  );

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());

  app.setGlobalPrefix('api', { exclude: ['health', 'l', 'l/app.js', 'l/app.css', 'd/app.css', 'd/:slug'] });

  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, '0.0.0.0');
  logger.log(`🚀 Chita backend on :${port}`);
  logger.log(`   CORS origins: ${corsOrigins.join(', ')}; web (credentials): ${[...webOrigins()].join(', ') || 'none'}`);
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

bootstrap().catch((err) => {
  console.error('Bootstrap failed:', err);
  process.exit(1);
});
