import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes, base64url: 43 chars, 256 bits of entropy. */
export function generateAuthToken(): string {
  return randomBytes(32).toString('base64url');
}

/** SHA-256 hex. A fast hash is enough for 256-bit random tokens and allows a
 *  unique-index lookup; only this hash is stored. */
export function hashAuthToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 h
export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 h
/** Expired rows older than this are deleted on every issue call. */
export const TOKEN_CLEANUP_GRACE_MS = 24 * 60 * 60 * 1000;
/** Silent per-user cap on issued tokens per purpose per hour. */
export const MAX_TOKENS_PER_HOUR = 3;
/** F8-09 desktop -> web sign-in: single use, 60 s. */
export const HANDOFF_TOKEN_TTL_MS = 60 * 1000;
/** A user opens the web account area from the desktop a few times an hour at most. */
export const MAX_HANDOFF_TOKENS_PER_HOUR = 30;
