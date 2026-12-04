"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Environment = exports.Collection = exports.CollectionMocks = exports.MOCKS_TOO_LARGE = exports.MOCKS_MAX_BYTES = exports.MOCK_BODY_MAX_BYTES = exports.MOCKS_MAX_PER_COLLECTION = exports.MockDefinition = exports.WorkspaceAccount = exports.CompanyRole = exports.AccountPlan = exports.AccountPlanState = exports.Workspace = exports.WorkspaceRole = exports.RenameWorkspaceInput = exports.CreateWorkspaceInput = exports.UpdateMemberRoleInput = exports.AcceptInviteInput = exports.InvitePreviewOutput = exports.InviteOutput = exports.InviteMailResult = exports.InviteTeamMemberInput = exports.InviteRole = exports.CreateTeamInput = exports.Variable = void 0;
exports.mocksCapError = mocksCapError;
const zod_1 = require("zod");
const share_1 = require("./share");
const request_1 = require("./request");
const uuid = zod_1.z.string().uuid();
// Variable: key-value. For `secret: true` the shared `value` is always ""
// (enforced server-side on every push); each user's own value lives in the
// local-only `variable_local_values` table and is surfaced as `localValue`.
exports.Variable = zod_1.z.object({
    key: zod_1.z.string().min(1).max(200),
    value: zod_1.z.string().max(10_000),
    /** @deprecated Unused since F1-04 (secrets live in variable_local_values). */
    secretRef: zod_1.z.string().nullable().optional(),
    // Local-only "current value" filled by the desktop main process on reads.
    // Never synced: stripped by the client before push and by the server scrub.
    localValue: zod_1.z.string().max(10_000).nullable().optional(),
    // Postman parity: unchecked rows are kept but skipped during {{}} resolution.
    enabled: zod_1.z.boolean().optional(),
    // Postman "secret" type: masked in the UI; shared value is always "".
    secret: zod_1.z.boolean().optional(),
});
// ─────────────────────────────────────────────────────────
// Team management
// ─────────────────────────────────────────────────────────
exports.CreateTeamInput = zod_1.z.object({
    name: zod_1.z.string().min(1).max(120),
});
/** Roles an invite may grant. OWNER is never granted by invite (F2-04b). */
exports.InviteRole = zod_1.z.enum(['EDITOR', 'VIEWER']);
exports.InviteTeamMemberInput = zod_1.z.object({
    teamId: uuid,
    email: zod_1.z.string().email(),
    role: exports.InviteRole.default('EDITOR'),
});
/** `sent`: SMTP accepted it. `failed`: SMTP error or timeout, the invite still
 *  exists. `disabled`: no SMTP on this server, share `link` yourself. */
exports.InviteMailResult = zod_1.z.enum(['sent', 'failed', 'disabled']);
/** POST /teams/:id/invite and POST /teams/:id/invites/:inviteId/resend. */
exports.InviteOutput = zod_1.z.object({
    id: uuid,
    teamId: uuid,
    email: zod_1.z.string(),
    code: zod_1.z.string(),
    role: exports.InviteRole,
    expiresAt: zod_1.z.string(),
    createdAt: zod_1.z.string(),
    mail: exports.InviteMailResult,
    mailConfigured: zod_1.z.boolean(),
    /** `${PUBLIC_URL}/l#invite/<code>` — HTTPS, clickable in chat and mail. */
    link: zod_1.z.string(),
});
/** GET /teams/invite/:code — read-only, same checks as accept. */
exports.InvitePreviewOutput = zod_1.z.object({
    teamName: zod_1.z.string(),
    inviterName: zod_1.z.string(),
    role: exports.InviteRole,
    expiresAt: zod_1.z.string(),
});
exports.AcceptInviteInput = zod_1.z.object({
    code: zod_1.z.string().min(8).max(64),
});
exports.UpdateMemberRoleInput = zod_1.z.object({
    teamId: uuid,
    userId: uuid,
    role: zod_1.z.enum(['OWNER', 'EDITOR', 'VIEWER']),
});
// ─────────────────────────────────────────────────────────
// Workspaces
// ─────────────────────────────────────────────────────────
exports.CreateWorkspaceInput = zod_1.z.object({
    name: zod_1.z.string().min(1).max(120),
    teamId: uuid.optional(), // omit = personal workspace
    // Optional client-supplied id. Lets the local-first desktop create the same
    // workspace row on backend and locally so sync push can find it.
    id: uuid.optional(),
});
exports.RenameWorkspaceInput = zod_1.z.object({
    id: uuid,
    name: zod_1.z.string().min(1).max(120),
});
// Caller's role in a workspace. null = personal workspace (the caller owns it).
exports.WorkspaceRole = zod_1.z.enum(['OWNER', 'EDITOR', 'VIEWER']).nullable();
exports.Workspace = zod_1.z.object({
    id: uuid,
    name: zod_1.z.string(),
    ownerUserId: uuid.nullable(),
    ownerTeamId: uuid.nullable(),
    currentRevision: zod_1.z.union([zod_1.z.bigint(), zod_1.z.number(), zod_1.z.string()]).transform((v) => String(v)),
    createdAt: zod_1.z.string().datetime(),
    // Optional so responses from an older backend (no role) still parse;
    // the client then keeps its stored role.
    role: exports.WorkspaceRole.optional(),
    // F8-04: 'plan' = the billing account lapsed past grace and this workspace
    // is over its cap; writes are refused (403 PLAN_READ_ONLY), reads work.
    readOnly: zod_1.z.literal('plan').optional(),
    // F5: comments, notifications and presence are on for this team workspace
    // (Business plan, trial and grace included). Absent from an older backend:
    // the desktop then hides the features.
    collab: zod_1.z.boolean().optional(),
    // F6: what the plan allows for sharing (publish docs, folder permissions,
    // forks). Absent from an older backend: the desktop hides the features.
    share: share_1.WorkspaceShare.optional(),
});
// F8-04: plan state of a billing account, as `GET /workspaces` reports it.
exports.AccountPlanState = zod_1.z.enum(['active', 'trial', 'grace', 'restricted']);
exports.AccountPlan = zod_1.z.object({
    plan: zod_1.z.string(),
    state: exports.AccountPlanState,
    graceUntil: zod_1.z.string().nullable(),
    trialEndsAt: zod_1.z.string().nullable().optional(),
    endsAt: zod_1.z.string().nullable().optional(),
    /** Restricted with read-only overflow (ever paid); false = growth-only. Absent before UI round 1. */
    readOnlyOverflow: zod_1.z.boolean().optional(),
});
exports.CompanyRole = zod_1.z.enum(['OWNER', 'ADMIN', 'MEMBER']);
/** Top-level `account` of `GET /workspaces`. Absent from older servers. */
exports.WorkspaceAccount = zod_1.z.object({
    personal: exports.AccountPlan,
    company: exports.AccountPlan.extend({ id: zod_1.z.string(), name: zod_1.z.string(), role: exports.CompanyRole }).optional(),
});
// ─────────────────────────────────────────────────────────
// Collections
// ─────────────────────────────────────────────────────────
// Mock-server entry attached to a collection. The local mock server (see
// electron/core/mock/server.ts) walks every collection's `mocks[]` and
// answers matching HTTP requests with the configured status/headers/body.
exports.MockDefinition = zod_1.z.object({
    id: zod_1.z.string(),
    name: zod_1.z.string().default(''),
    /** HTTP method to match. Use '*' to match any method. */
    method: zod_1.z.string().default('GET'),
    /** Path pattern. `:name` segments match a single non-slash segment;
     *  `*` matches the rest of the path. Anchored to the start of the URL.
     *  Example: `/users/:id` matches `/users/123` but not `/users/123/posts`. */
    pathPattern: zod_1.z.string().default('/'),
    enabled: zod_1.z.boolean().default(true),
    status: zod_1.z.number().int().min(100).max(599).default(200),
    headers: zod_1.z
        .array(zod_1.z.object({ key: zod_1.z.string(), value: zod_1.z.string() }))
        .default([]),
    contentType: zod_1.z.string().default('application/json'),
    body: zod_1.z.string().default(''),
    /** Artificial latency before sending the response. */
    delayMs: zod_1.z.number().int().min(0).max(60_000).default(0),
});
// F3-03: mock definitions sync as the `mocks` field of the collection row
// (docs/decisions/F3.md). Caps keep a collection row under the 1 MB push chunk.
exports.MOCKS_MAX_PER_COLLECTION = 100;
exports.MOCK_BODY_MAX_BYTES = 128 * 1024;
exports.MOCKS_MAX_BYTES = 512 * 1024;
/** Error code prefix main raises when a mocks edit would grow past the caps. */
exports.MOCKS_TOO_LARGE = 'MOCKS_TOO_LARGE';
const utf8Bytes = (s) => new TextEncoder().encode(s).length;
/** Why a collection's mock list cannot sync (count, body or total size), or null. */
function mocksCapError(mocks) {
    if (mocks.length > exports.MOCKS_MAX_PER_COLLECTION) {
        return `A collection can hold at most ${exports.MOCKS_MAX_PER_COLLECTION} mocks.`;
    }
    for (const m of mocks) {
        const body = m?.body;
        if (typeof body === 'string' && utf8Bytes(body) > exports.MOCK_BODY_MAX_BYTES) {
            return `A mock response body is larger than ${exports.MOCK_BODY_MAX_BYTES / 1024} KB.`;
        }
    }
    if (utf8Bytes(JSON.stringify(mocks)) > exports.MOCKS_MAX_BYTES) {
        return `A collection's mocks are larger than ${exports.MOCKS_MAX_BYTES / 1024} KB.`;
    }
    return null;
}
/** Wire `mocks` of a collection upsert, caps included (server 400, main check before queuing). */
exports.CollectionMocks = zod_1.z.array(exports.MockDefinition).superRefine((list, ctx) => {
    const err = mocksCapError(list);
    if (err)
        ctx.addIssue({ code: zod_1.z.ZodIssueCode.custom, message: err });
});
exports.Collection = zod_1.z.object({
    id: uuid,
    workspaceId: uuid,
    parentId: uuid.nullable(),
    name: zod_1.z.string().min(1).max(200),
    // Free-form documentation for the collection (markdown). Shown in the
    // "Documentation" modal and synced like any other collection field.
    description: zod_1.z.string().max(200_000).default(''),
    sortOrder: zod_1.z.number().int().default(0),
    variables: zod_1.z.array(exports.Variable).default([]),
    mocks: zod_1.z.array(exports.MockDefinition).default([]),
    // Folder-level auth. Requests (and sub-folders) whose auth is `inherit`
    // resolve to the nearest ancestor's auth. Defaults to `inherit` so a fresh
    // folder is transparent.
    auth: request_1.RequestAuth.default({ type: 'inherit' }),
    // Folder-level headers. Every request below this folder sends them; a
    // deeper folder or the request itself overrides a header with the same
    // name (case-insensitive).
    headers: zod_1.z.array(request_1.HeaderRow).default([]),
    // Only set when the row was loaded from server (not for local-only).
    revision: zod_1.z.string().optional(),
});
// ─────────────────────────────────────────────────────────
// Environments
// ─────────────────────────────────────────────────────────
exports.Environment = zod_1.z.object({
    id: uuid,
    workspaceId: uuid,
    name: zod_1.z.string().min(1).max(120),
    sortOrder: zod_1.z.number().int().default(0),
    variables: zod_1.z.array(exports.Variable).default([]),
    revision: zod_1.z.string().optional(),
});
//# sourceMappingURL=workspace.js.map