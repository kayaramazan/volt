"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_HANDOFF_TOKENS_PER_HOUR = exports.HANDOFF_TOKEN_TTL_MS = exports.MAX_TOKENS_PER_HOUR = exports.TOKEN_CLEANUP_GRACE_MS = exports.VERIFY_TOKEN_TTL_MS = exports.RESET_TOKEN_TTL_MS = void 0;
exports.generateAuthToken = generateAuthToken;
exports.hashAuthToken = hashAuthToken;
const node_crypto_1 = require("node:crypto");
/** 32 random bytes, base64url: 43 chars, 256 bits of entropy. */
function generateAuthToken() {
    return (0, node_crypto_1.randomBytes)(32).toString('base64url');
}
/** SHA-256 hex. A fast hash is enough for 256-bit random tokens and allows a
 *  unique-index lookup; only this hash is stored. */
function hashAuthToken(raw) {
    return (0, node_crypto_1.createHash)('sha256').update(raw, 'utf8').digest('hex');
}
exports.RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 h
exports.VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 h
/** Expired rows older than this are deleted on every issue call. */
exports.TOKEN_CLEANUP_GRACE_MS = 24 * 60 * 60 * 1000;
/** Silent per-user cap on issued tokens per purpose per hour. */
exports.MAX_TOKENS_PER_HOUR = 3;
/** F8-09 desktop -> web sign-in: single use, 60 s. */
exports.HANDOFF_TOKEN_TTL_MS = 60 * 1000;
/** A user opens the web account area from the desktop a few times an hour at most. */
exports.MAX_HANDOFF_TOKENS_PER_HOUR = 30;
//# sourceMappingURL=auth-token.js.map