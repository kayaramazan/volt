// Shared enums + constants used across desktop and backend.

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const BODY_TYPES = ['none', 'raw', 'form', 'urlencoded', 'binary'] as const;
export type BodyType = (typeof BODY_TYPES)[number];

export const RAW_BODY_LANGUAGES = ['json', 'xml', 'html', 'text', 'javascript'] as const;
export type RawBodyLanguage = (typeof RAW_BODY_LANGUAGES)[number];

export const AUTH_TYPES = ['none', 'bearer', 'basic', 'apiKey'] as const;
export type AuthType = (typeof AUTH_TYPES)[number];

export const API_KEY_PLACEMENTS = ['header', 'query'] as const;
export type ApiKeyPlacement = (typeof API_KEY_PLACEMENTS)[number];

export const TEAM_ROLES = ['OWNER', 'EDITOR', 'VIEWER'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const PLATFORMS = ['macos', 'windows', 'linux'] as const;
export type Platform = (typeof PLATFORMS)[number];

// Soft cap on response body size stored in local DB (and sent over wire).
// Anything larger gets a "save to file" affordance.
export const RESPONSE_BODY_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

// Sync constants
export const SYNC_PUSH_DEBOUNCE_MS = 5_000;
export const SYNC_PULL_INTERVAL_MS = 30_000;
export const SYNC_SSE_HEARTBEAT_MS = 30_000;

// Error codes (string identifiers, language-agnostic)
export const ERROR_CODES = {
  // Auth
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  // Generic per-IP / per-user throttle (F2-05). Says nothing about accounts.
  RATE_LIMITED: 'RATE_LIMITED',
  // Reset or verification token unknown, used or expired (F2-05).
  TOKEN_INVALID: 'TOKEN_INVALID',
  GOOGLE_NOT_CONFIGURED: 'GOOGLE_NOT_CONFIGURED',
  NO_PASSWORD: 'NO_PASSWORD',
  // Sending or accepting an invite needs a verified email when mail is set up.
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  // Teams
  NOT_TEAM_MEMBER: 'NOT_TEAM_MEMBER',
  NOT_TEAM_OWNER: 'NOT_TEAM_OWNER',
  CANNOT_REMOVE_LAST_OWNER: 'CANNOT_REMOVE_LAST_OWNER',
  INVITE_EXPIRED: 'INVITE_EXPIRED',
  INVITE_ALREADY_ACCEPTED: 'INVITE_ALREADY_ACCEPTED',
  // The invite was addressed to a different email than the signed-in account.
  INVITE_EMAIL_MISMATCH: 'INVITE_EMAIL_MISMATCH',
  INVITE_NOT_FOUND: 'INVITE_NOT_FOUND',
  // Sync
  REVISION_CONFLICT: 'REVISION_CONFLICT',
  WORKSPACE_NOT_FOUND: 'WORKSPACE_NOT_FOUND',
  // F3: a push would add a row past a per-workspace cap (e.g. 200 chain
  // boards). The response carries `table` and `rowId` at the top level so the
  // desktop parks that one row and resends the rest.
  SYNC_ROW_LIMIT: 'SYNC_ROW_LIMIT',
  // Invalid payload (same code the global filter uses for zod errors).
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  // Request
  INVALID_URL: 'INVALID_URL',
  REQUEST_FAILED: 'REQUEST_FAILED',
  REQUEST_TIMEOUT: 'REQUEST_TIMEOUT',
  REQUEST_CANCELLED: 'REQUEST_CANCELLED',
  // Billing. The STRIPE names are wire codes that released apps know; the
  // provider is Polar.
  STRIPE_NOT_CONFIGURED: 'STRIPE_NOT_CONFIGURED',
  STRIPE_PRICE_NOT_CONFIGURED: 'STRIPE_PRICE_NOT_CONFIGURED',
  WEBHOOK_SECRET_NOT_SET: 'WEBHOOK_SECRET_NOT_SET',
  MISSING_SIGNATURE: 'MISSING_SIGNATURE',
  INVALID_SIGNATURE: 'INVALID_SIGNATURE',
  NO_STRIPE_CUSTOMER: 'NO_STRIPE_CUSTOMER',
  // RBAC
  TEAM_VIEWER_READ_ONLY: 'TEAM_VIEWER_READ_ONLY',
  // Plan limits (paid tier)
  PLAN_LIMIT_EXCEEDED: 'PLAN_LIMIT_EXCEEDED',
  // F8-04: the workspace's account lapsed past grace; writes refused, reads work.
  PLAN_READ_ONLY: 'PLAN_READ_ONLY',
  // F8-01 companies
  // The user already belongs to a company (one company per user). Accept and
  // create answer 409 with `company` (the user's own company name).
  ALREADY_IN_COMPANY: 'ALREADY_IN_COMPANY',
  // The caller's company role does not allow this (e.g. a MEMBER creating a team).
  COMPANY_ROLE: 'COMPANY_ROLE',
  NOT_COMPANY_MEMBER: 'NOT_COMPANY_MEMBER',
  // The company owner cannot leave or be removed; transfer ownership first.
  CANNOT_REMOVE_COMPANY_OWNER: 'CANNOT_REMOVE_COMPANY_OWNER',
  // Adding someone from another company to a team (no new guests).
  GUEST_NOT_ALLOWED: 'GUEST_NOT_ALLOWED',
  // A pending invite for this address already exists in the company.
  INVITE_EXISTS: 'INVITE_EXISTS',
  // Company delete needs the paid subscription to be cancelled first.
  SUBSCRIPTION_ACTIVE: 'SUBSCRIPTION_ACTIVE',
  // F8-02 billing
  TRIAL_ALREADY_USED: 'TRIAL_ALREADY_USED',
  SEATS_BELOW_USED: 'SEATS_BELOW_USED',
  // Polar refused a seat change: payment failed (402), subscription not active (403), or a change in progress (409).
  SEATS_CHANGE_REFUSED: 'SEATS_CHANGE_REFUSED',
  NO_STRIPE_SUBSCRIPTION: 'NO_STRIPE_SUBSCRIPTION',
  // F8-08: the plan has no audit log.
  PLAN_FEATURE_UNAVAILABLE: 'PLAN_FEATURE_UNAVAILABLE',
  // F8 review: billing provider unreachable (503); web login from a non-web Origin (403).
  BILLING_UNAVAILABLE: 'BILLING_UNAVAILABLE',
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
  // F4 change history: the version cannot be rebuilt (outside retention,
  // before the row existed, or a value that is not stored) — 422.
  HISTORY_UNAVAILABLE: 'HISTORY_UNAVAILABLE',
  // F4: restore with `expectedRevision` while the row changed meanwhile — 409.
  HISTORY_STALE: 'HISTORY_STALE',
  // F4: unknown row or history entry (or outside retention) — 404.
  HISTORY_NOT_FOUND: 'HISTORY_NOT_FOUND',
  // F5 collaboration: the target row is not a live row of the workspace — 404.
  ROW_NOT_FOUND: 'ROW_NOT_FOUND',
  // F5: unknown comment (or one the caller cannot see) — 404.
  COMMENT_NOT_FOUND: 'COMMENT_NOT_FOUND',
  // F5: edit or delete a comment you may not change (not the author / owner) — 403.
  COMMENT_FORBIDDEN: 'COMMENT_FORBIDDEN',
  // F5: 1,000 comments on one row — 422.
  COMMENT_LIMIT: 'COMMENT_LIMIT',
  // F5: presence connection unknown on this instance or not the caller's — 404.
  PRESENCE_UNKNOWN: 'PRESENCE_UNKNOWN',
  // F5 (desktop-side check, never sent by the server): body holds a secret value.
  COMMENT_HAS_SECRET: 'COMMENT_HAS_SECRET',
  // F6-02: a write to a folder the caller may not edit (single-row paths: restore, folder-access) — 403.
  FOLDER_READ_ONLY: 'FOLDER_READ_ONLY',
  // F6-04: the collection has more requests than a public page may hold — 422.
  DOCS_TOO_LARGE: 'DOCS_TOO_LARGE',
  // F6-03 fork and merge (F6b).
  // Unknown fork, or one the caller cannot see — 404.
  FORK_NOT_FOUND: 'FORK_NOT_FOUND',
  // Target is not a team workspace of the same company (or is the source itself) — 403.
  FORK_TARGET_INVALID: 'FORK_TARGET_INVALID',
  // The collection has more than 2,000 rows — 422.
  FORK_TOO_LARGE: 'FORK_TOO_LARGE',
  // 20 forks of the source workspace already — 422.
  FORK_LIMIT: 'FORK_LIMIT',
  // The source is gone: the fork can no longer merge — 409.
  FORK_DETACHED: 'FORK_DETACHED',
  // The fork's own root folder (or workspace) was deleted: nothing can merge — 409.
  FORK_ROOT_DELETED: 'FORK_ROOT_DELETED',
  // Either workspace moved since the preview — 409.
  MERGE_STALE: 'MERGE_STALE',
  // More than 500 changed rows — 422.
  MERGE_TOO_LARGE: 'MERGE_TOO_LARGE',
  // A conflict group has no resolution — 422.
  MERGE_UNRESOLVED: 'MERGE_UNRESOLVED',
} as const;
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export const ERROR_MESSAGES_EN: Record<ErrorCode, string> = {
  INVALID_CREDENTIALS: 'Incorrect email or password.',
  ACCOUNT_LOCKED: 'Too many failed attempts. Try again later.',
  EMAIL_TAKEN: 'An account with this email already exists.',
  SESSION_EXPIRED: 'Your session has expired. Please sign in again.',
  RATE_LIMITED: 'Please wait a moment before trying again.',
  TOKEN_INVALID: 'This link is invalid or has expired.',
  GOOGLE_NOT_CONFIGURED: 'Google sign-in is not available on this server.',
  NO_PASSWORD: 'This account has no password yet. Use "Forgot password" to add one.',
  EMAIL_NOT_VERIFIED: 'Verify your email address first.',
  NOT_TEAM_MEMBER: 'You are not a member of this team.',
  NOT_TEAM_OWNER: 'Only the team owner can perform this action.',
  CANNOT_REMOVE_LAST_OWNER: 'A team must have at least one owner.',
  INVITE_EXPIRED: 'This invitation has expired.',
  INVITE_ALREADY_ACCEPTED: 'This invitation has already been used.',
  INVITE_EMAIL_MISMATCH: 'This invitation was sent to a different email address.',
  INVITE_NOT_FOUND: 'This invitation code is not valid.',
  REVISION_CONFLICT: 'Your workspace is out of date. Pulling latest changes...',
  WORKSPACE_NOT_FOUND: 'Workspace not found or you do not have access.',
  SYNC_ROW_LIMIT: 'This workspace holds the maximum number of these items.',
  VALIDATION_ERROR: 'Invalid input.',
  INVALID_URL: 'The URL is not valid.',
  REQUEST_FAILED: 'The request failed.',
  REQUEST_TIMEOUT: 'The request timed out.',
  REQUEST_CANCELLED: 'The request was cancelled.',
  STRIPE_NOT_CONFIGURED: 'Billing is not enabled on this server.',
  STRIPE_PRICE_NOT_CONFIGURED: 'No paid plan is configured on this server.',
  WEBHOOK_SECRET_NOT_SET: 'Billing webhook secret is not configured.',
  MISSING_SIGNATURE: 'Missing webhook signature headers.',
  INVALID_SIGNATURE: 'Invalid webhook signature.',
  NO_STRIPE_CUSTOMER: 'This account has no billing customer yet.',
  TEAM_VIEWER_READ_ONLY: 'Viewers cannot modify team data.',
  PLAN_LIMIT_EXCEEDED: 'Your plan limit has been reached — upgrade to add more.',
  PLAN_READ_ONLY: 'This workspace is read-only because of your plan.',
  ALREADY_IN_COMPANY: 'You are already in a company. A person can belong to one company. Leave it first.',
  COMPANY_ROLE: 'Only company owners and admins can do this.',
  NOT_COMPANY_MEMBER: 'You are not a member of this company.',
  CANNOT_REMOVE_COMPANY_OWNER: 'The company owner cannot leave or be removed. Transfer ownership first.',
  GUEST_NOT_ALLOWED: 'This person is in another company and cannot be added as a guest.',
  INVITE_EXISTS: 'This address already has an invite.',
  SUBSCRIPTION_ACTIVE: 'Cancel the subscription first.',
  TRIAL_ALREADY_USED: 'The trial has already been used for this account.',
  SEATS_BELOW_USED: 'Seats cannot be lower than the number in use.',
  SEATS_CHANGE_REFUSED: 'The seat change was refused by the payment provider.',
  NO_STRIPE_SUBSCRIPTION: 'This account has no paid subscription yet.',
  PLAN_FEATURE_UNAVAILABLE: 'This feature is not part of your plan.',
  BILLING_UNAVAILABLE: 'Billing is temporarily unavailable. Try again in a few minutes.',
  ORIGIN_NOT_ALLOWED: 'Sign in from the Chita website.',
  HISTORY_UNAVAILABLE: 'This version is no longer available.',
  HISTORY_STALE: 'Someone changed this just now. Reload the history and try again.',
  HISTORY_NOT_FOUND: 'This history entry was not found.',
  ROW_NOT_FOUND: 'This item no longer exists.',
  COMMENT_NOT_FOUND: 'This comment was not found.',
  COMMENT_FORBIDDEN: 'You cannot change this comment.',
  COMMENT_LIMIT: 'This item has reached the comment limit.',
  PRESENCE_UNKNOWN: 'Presence connection not found.',
  COMMENT_HAS_SECRET: 'This comment contains a secret value.',
  FOLDER_READ_ONLY: 'You can view this folder but not edit it.',
  DOCS_TOO_LARGE: 'This collection is too large for one public page. Publish a subfolder.',
  FORK_NOT_FOUND: 'This fork was not found.',
  FORK_TARGET_INVALID: 'A fork can only go to another team workspace of the same company.',
  FORK_TOO_LARGE: 'This collection is too large to fork. Fork a subfolder.',
  FORK_LIMIT: 'This workspace already has 20 forks.',
  FORK_DETACHED: 'The source of this fork no longer exists.',
  FORK_ROOT_DELETED: 'This fork was deleted in its workspace. Restore it or fork again.',
  MERGE_STALE: 'Either side changed since the preview. Preview again.',
  MERGE_TOO_LARGE: 'Too many changes to merge at once (500 rows).',
  MERGE_UNRESOLVED: 'Pick Fork or Source for every conflict.',
};

// Plan limits live in ./plans.ts (F8-03); PLAN_LIMITS is re-exported from there.
