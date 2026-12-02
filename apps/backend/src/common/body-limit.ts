import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNC_PUSH_BODY_LIMIT_BYTES } from '@volt/shared';

/**
 * JSON body limit (docs/decisions/F0.5.md P-01): 2 MiB fits one push chunk
 * (<= 1 MiB of changes, or one change up to 1.9 MiB). Registered before Nest's
 * default parsers, which then skip json; rawBody (Stripe webhook) is kept.
 * Larger bodies fail with body-parser's `entity.too.large`, which
 * GlobalExceptionFilter maps to 413.
 */
export function configureBodyParsers(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: SYNC_PUSH_BODY_LIMIT_BYTES });
}
