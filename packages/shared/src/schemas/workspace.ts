import { z } from 'zod';

import { WorkspaceShare } from './share';

import { HeaderRow, RequestAuth } from './request';

const uuid = z.string().uuid();

// Variable: key-value. For `secret: true` the shared `value` is always ""
// (enforced server-side on every push); each user's own value lives in the
// local-only `variable_local_values` table and is surfaced as `localValue`.
export const Variable = z.object({
  key: z.string().min(1).max(200),
  value: z.string().max(10_000),
  /** @deprecated Unused since F1-04 (secrets live in variable_local_values). */
  secretRef: z.string().nullable().optional(),
  // Local-only "current value" filled by the desktop main process on reads.
  // Never synced: stripped by the client before push and by the server scrub.
  localValue: z.string().max(10_000).nullable().optional(),
  // Postman parity: unchecked rows are kept but skipped during {{}} resolution.
  enabled: z.boolean().optional(),
  // Postman "secret" type: masked in the UI; shared value is always "".
  secret: z.boolean().optional(),
});
export type Variable = z.infer<typeof Variable>;

// ─────────────────────────────────────────────────────────
// Team management
// ─────────────────────────────────────────────────────────

export const CreateTeamInput = z.object({
  name: z.string().min(1).max(120),
});

/** Roles an invite may grant. OWNER is never granted by invite (F2-04b). */
export const InviteRole = z.enum(['EDITOR', 'VIEWER']);
export type InviteRole = z.infer<typeof InviteRole>;

export const InviteTeamMemberInput = z.object({
  teamId: uuid,
  email: z.string().email(),
  role: InviteRole.default('EDITOR'),
});

/** `sent`: SMTP accepted it. `failed`: SMTP error or timeout, the invite still
 *  exists. `disabled`: no SMTP on this server, share `link` yourself. */
export const InviteMailResult = z.enum(['sent', 'failed', 'disabled']);
export type InviteMailResult = z.infer<typeof InviteMailResult>;

/** POST /teams/:id/invite and POST /teams/:id/invites/:inviteId/resend. */
export const InviteOutput = z.object({
  id: uuid,
  teamId: uuid,
  email: z.string(),
  code: z.string(),
  role: InviteRole,
  expiresAt: z.string(),
  createdAt: z.string(),
  mail: InviteMailResult,
  mailConfigured: z.boolean(),
  /** `${PUBLIC_URL}/l#invite/<code>` — HTTPS, clickable in chat and mail. */
  link: z.string(),
});
export type InviteOutput = z.infer<typeof InviteOutput>;

/** GET /teams/invite/:code — read-only, same checks as accept. */
export const InvitePreviewOutput = z.object({
  teamName: z.string(),
  inviterName: z.string(),
  role: InviteRole,
  expiresAt: z.string(),
});
export type InvitePreviewOutput = z.infer<typeof InvitePreviewOutput>;

export const AcceptInviteInput = z.object({
  code: z.string().min(8).max(64),
});

export const UpdateMemberRoleInput = z.object({
  teamId: uuid,
  userId: uuid,
  role: z.enum(['OWNER', 'EDITOR', 'VIEWER']),
});

// ─────────────────────────────────────────────────────────
// Workspaces
// ─────────────────────────────────────────────────────────

export const CreateWorkspaceInput = z.object({
  name: z.string().min(1).max(120),
  teamId: uuid.optional(), // omit = personal workspace
  // Optional client-supplied id. Lets the local-first desktop create the same
  // workspace row on backend and locally so sync push can find it.
  id: uuid.optional(),
});

export const RenameWorkspaceInput = z.object({
  id: uuid,
  name: z.string().min(1).max(120),
});

// Caller's role in a workspace. null = personal workspace (the caller owns it).
export const WorkspaceRole = z.enum(['OWNER', 'EDITOR', 'VIEWER']).nullable();
export type WorkspaceRole = z.infer<typeof WorkspaceRole>;

export const Workspace = z.object({
  id: uuid,
  name: z.string(),
  ownerUserId: uuid.nullable(),
  ownerTeamId: uuid.nullable(),
  currentRevision: z.union([z.bigint(), z.number(), z.string()]).transform((v) => String(v)),
  createdAt: z.string().datetime(),
  // Optional so responses from an older backend (no role) still parse;
  // the client then keeps its stored role.
  role: WorkspaceRole.optional(),
  // F8-04: 'plan' = the billing account lapsed past grace and this workspace
  // is over its cap; writes are refused (403 PLAN_READ_ONLY), reads work.
  readOnly: z.literal('plan').optional(),
  // F5: comments, notifications and presence are on for this team workspace
  // (Business plan, trial and grace included). Absent from an older backend:
  // the desktop then hides the features.
  collab: z.boolean().optional(),
  // F6: what the plan allows for sharing (publish docs, folder permissions,
  // forks). Absent from an older backend: the desktop hides the features.
  share: WorkspaceShare.optional(),
});

// F8-04: plan state of a billing account, as `GET /workspaces` reports it.
export const AccountPlanState = z.enum(['active', 'trial', 'grace', 'restricted']);
export const AccountPlan = z.object({
  plan: z.string(),
  state: AccountPlanState,
  graceUntil: z.string().nullable(),
  trialEndsAt: z.string().nullable().optional(),
  endsAt: z.string().nullable().optional(),
  /** Restricted with read-only overflow (ever paid); false = growth-only. Absent before UI round 1. */
  readOnlyOverflow: z.boolean().optional(),
});
export type AccountPlan = z.infer<typeof AccountPlan>;
export const CompanyRole = z.enum(['OWNER', 'ADMIN', 'MEMBER']);
export type CompanyRole = z.infer<typeof CompanyRole>;
/** Top-level `account` of `GET /workspaces`. Absent from older servers. */
export const WorkspaceAccount = z.object({
  personal: AccountPlan,
  company: AccountPlan.extend({ id: z.string(), name: z.string(), role: CompanyRole }).optional(),
});
export type WorkspaceAccount = z.infer<typeof WorkspaceAccount>;

// ─────────────────────────────────────────────────────────
// Collections
// ─────────────────────────────────────────────────────────

// Mock-server entry attached to a collection. The local mock server (see
// electron/core/mock/server.ts) walks every collection's `mocks[]` and
// answers matching HTTP requests with the configured status/headers/body.
export const MockDefinition = z.object({
  id: z.string(),
  name: z.string().default(''),
  /** HTTP method to match. Use '*' to match any method. */
  method: z.string().default('GET'),
  /** Path pattern. `:name` segments match a single non-slash segment;
   *  `*` matches the rest of the path. Anchored to the start of the URL.
   *  Example: `/users/:id` matches `/users/123` but not `/users/123/posts`. */
  pathPattern: z.string().default('/'),
  enabled: z.boolean().default(true),
  status: z.number().int().min(100).max(599).default(200),
  headers: z
    .array(z.object({ key: z.string(), value: z.string() }))
    .default([]),
  contentType: z.string().default('application/json'),
  body: z.string().default(''),
  /** Artificial latency before sending the response. */
  delayMs: z.number().int().min(0).max(60_000).default(0),
});
export type MockDefinition = z.infer<typeof MockDefinition>;

// F3-03: mock definitions sync as the `mocks` field of the collection row
// (docs/decisions/F3.md). Caps keep a collection row under the 1 MB push chunk.
export const MOCKS_MAX_PER_COLLECTION = 100;
export const MOCK_BODY_MAX_BYTES = 128 * 1024;
export const MOCKS_MAX_BYTES = 512 * 1024;
/** Error code prefix main raises when a mocks edit would grow past the caps. */
export const MOCKS_TOO_LARGE = 'MOCKS_TOO_LARGE';

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

/** Why a collection's mock list cannot sync (count, body or total size), or null. */
export function mocksCapError(mocks: ReadonlyArray<unknown>): string | null {
  if (mocks.length > MOCKS_MAX_PER_COLLECTION) {
    return `A collection can hold at most ${MOCKS_MAX_PER_COLLECTION} mocks.`;
  }
  for (const m of mocks) {
    const body = (m as { body?: unknown } | null)?.body;
    if (typeof body === 'string' && utf8Bytes(body) > MOCK_BODY_MAX_BYTES) {
      return `A mock response body is larger than ${MOCK_BODY_MAX_BYTES / 1024} KB.`;
    }
  }
  if (utf8Bytes(JSON.stringify(mocks)) > MOCKS_MAX_BYTES) {
    return `A collection's mocks are larger than ${MOCKS_MAX_BYTES / 1024} KB.`;
  }
  return null;
}

/** Wire `mocks` of a collection upsert, caps included (server 400, main check before queuing). */
export const CollectionMocks = z.array(MockDefinition).superRefine((list, ctx) => {
  const err = mocksCapError(list);
  if (err) ctx.addIssue({ code: z.ZodIssueCode.custom, message: err });
});

export const Collection = z.object({
  id: uuid,
  workspaceId: uuid,
  parentId: uuid.nullable(),
  name: z.string().min(1).max(200),
  // Free-form documentation for the collection (markdown). Shown in the
  // "Documentation" modal and synced like any other collection field.
  description: z.string().max(200_000).default(''),
  sortOrder: z.number().int().default(0),
  variables: z.array(Variable).default([]),
  mocks: z.array(MockDefinition).default([]),
  // Folder-level auth. Requests (and sub-folders) whose auth is `inherit`
  // resolve to the nearest ancestor's auth. Defaults to `inherit` so a fresh
  // folder is transparent.
  auth: RequestAuth.default({ type: 'inherit' }),
  // Folder-level headers. Every request below this folder sends them; a
  // deeper folder or the request itself overrides a header with the same
  // name (case-insensitive).
  headers: z.array(HeaderRow).default([]),
  // Only set when the row was loaded from server (not for local-only).
  revision: z.string().optional(),
});
export type Collection = z.infer<typeof Collection>;

// ─────────────────────────────────────────────────────────
// Environments
// ─────────────────────────────────────────────────────────

export const Environment = z.object({
  id: uuid,
  workspaceId: uuid,
  name: z.string().min(1).max(120),
  sortOrder: z.number().int().default(0),
  variables: z.array(Variable).default([]),
  revision: z.string().optional(),
});
export type Environment = z.infer<typeof Environment>;
