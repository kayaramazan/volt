"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.configureBodyParsers = configureBodyParsers;
const shared_1 = require("@volt/shared");
/**
 * JSON body limit (docs/decisions/F0.5.md P-01): 2 MiB fits one push chunk
 * (<= 1 MiB of changes, or one change up to 1.9 MiB). Registered before Nest's
 * default parsers, which then skip json; rawBody (Stripe webhook) is kept.
 * Larger bodies fail with body-parser's `entity.too.large`, which
 * GlobalExceptionFilter maps to 413.
 */
function configureBodyParsers(app) {
    app.useBodyParser('json', { limit: shared_1.SYNC_PUSH_BODY_LIMIT_BYTES });
}
//# sourceMappingURL=body-limit.js.map