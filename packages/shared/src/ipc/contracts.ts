// IPC contract registry.
// Every channel between renderer and main is declared here with input/output
// Zod schemas. The preload script uses this list to auto-generate a typed
// window.volt API for the renderer.
//
// Naming convention: <domain>:<verb>  (e.g., "request:send", "collection:list")

import { z } from 'zod';
import {
  ApiRequest,
  Collection,
  Environment,
  HeaderRow,
  HistoryEntry,
  MockDefinition,
  ResponseBodyPayload,
  RequestAuth,
  SendRequestInput,
  SendRequestOutput,
  Workspace,
  Variable,
  GLOBALS_MAX_VARIABLES,
  CHAIN_FOLDER_MAX,
  ChainSummarySchema,
  ChainViewport,
} from '../index';

const uuid = z.string().uuid();

// ─────────────────────────────────────────────────────────
// Request execution
// ─────────────────────────────────────────────────────────

export const RequestSendContract = {
  input: SendRequestInput,
  output: SendRequestOutput,
} as const;

export const RequestCancelContract = {
  input: z.object({ inFlightId: z.string() }),
  output: z.object({ cancelled: z.boolean() }),
} as const;

// Save the body of the last response to a user-chosen file. Caller passes
// either base64-encoded body (small responses) or a temp file path (large
// responses that were streamed to disk).
export const ResponseSaveBodyContract = {
  input: z
    .object({
      defaultName: z.string(),
      contentBase64: z.string().nullable().optional(),
      tempPath: z.string().nullable().optional(),
    })
    .refine((d) => Boolean(d.contentBase64) || Boolean(d.tempPath), {
      message: 'Either contentBase64 or tempPath must be provided',
    }),
  output: z.object({
    success: z.boolean(),
    cancelled: z.boolean().optional(),
    path: z.string().optional(),
    errorMessage: z.string().optional(),
  }),
} as const;

// Response bodies live in the main process (F0.5 P-02). The renderer asks for
// the displayed tab's body by responseId; main answers from its LRU, then the
// history row, else `evicted`. `format: true` returns a re-indented copy of a
// large JSON/XML body (`formatted: false` + empty text when it can't).
export const ResponseGetBodyContract = {
  input: z.object({ responseId: z.string().min(1), format: z.boolean().optional() }),
  output: ResponseBodyPayload,
} as const;

// Drop a body from the main-process cache (tab closed / replaced), or all of
// them (workspace switch).
export const ResponseReleaseContract = {
  input: z.object({ responseId: z.string().min(1).optional(), all: z.boolean().optional() }),
  output: z.object({ ok: z.literal(true) }),
} as const;

// Save / copy from the original bytes held in main.
export const ResponseSaveContract = {
  input: z.object({ responseId: z.string().min(1), defaultName: z.string() }),
  output: ResponseSaveBodyContract.output,
} as const;

export const ResponseCopyContract = {
  input: z.object({ responseId: z.string().min(1) }),
  output: z.object({ ok: z.boolean(), errorMessage: z.string().optional() }),
} as const;

// gRPC — proto loading + unary call. Streaming + reflection come in a
// follow-up milestone. The proto file is referenced by absolute path on
// disk; the renderer picks it via a file dialog and stores the path on the
// request's body.
export const GrpcLoadProtoContract = {
  input: z.object({ protoPath: z.string().min(1) }),
  output: z.object({
    ok: z.boolean(),
    services: z
      .array(
        z.object({
          name: z.string(),
          methods: z.array(
            z.object({
              name: z.string(),
              requestStream: z.boolean(),
              responseStream: z.boolean(),
              requestType: z.string(),
              responseType: z.string(),
            }),
          ),
        }),
      )
      .default([]),
    error: z.string().optional(),
  }),
} as const;

export const GrpcInvokeContract = {
  input: z.object({
    address: z.string().min(1),
    protoPath: z.string().min(1),
    service: z.string().min(1),
    method: z.string().min(1),
    message: z.string().default('{}'),
    metadata: z.record(z.string()).optional(),
    timeoutMs: z.number().int().min(0).optional(),
  }),
  output: z.discriminatedUnion('ok', [
    z.object({
      ok: z.literal(true),
      response: z.unknown(),
      durationMs: z.number(),
    }),
    z.object({
      ok: z.literal(false),
      errorCode: z.string(),
      errorMessage: z.string(),
      durationMs: z.number(),
    }),
  ]),
} as const;

// Streaming RPCs — open returns a connectionId; the renderer drives further
// sends via grpc:streamSend / grpc:streamHalfClose and tears down via
// grpc:streamClose. Server → client messages and state changes are pushed
// back as `grpc:stream:message` / `grpc:stream:state` events.
export const GrpcOpenStreamContract = {
  input: z.object({
    address: z.string().min(1),
    protoPath: z.string().min(1),
    service: z.string().min(1),
    method: z.string().min(1),
    message: z.string().optional(),
    metadata: z.record(z.string()).optional(),
  }),
  output: z.discriminatedUnion('ok', [
    z.object({
      ok: z.literal(true),
      connectionId: z.string(),
      mode: z.enum(['server', 'client', 'bidi']),
    }),
    z.object({
      ok: z.literal(false),
      errorCode: z.string(),
      errorMessage: z.string(),
    }),
  ]),
} as const;

export const GrpcStreamSendContract = {
  input: z.object({ connectionId: z.string(), message: z.string() }),
  output: z.object({ ok: z.boolean(), error: z.string().optional() }),
} as const;

export const GrpcStreamHalfCloseContract = {
  input: z.object({ connectionId: z.string() }),
  output: z.object({ ok: z.boolean(), error: z.string().optional() }),
} as const;

export const GrpcStreamCloseContract = {
  input: z.object({ connectionId: z.string() }),
  output: z.object({ ok: z.boolean() }),
} as const;

// Plugin runtime — discovers user-supplied .js files under the plugins
// folder, evaluates each in its own vm context, and exposes registered
// response-body transformers. UI surfaces include a Plugins modal (list +
// reload + open folder) and a Transform dropdown in the response viewer.
const TransformerInfoSchema = z.object({
  id: z.string(),
  pluginId: z.string(),
  localId: z.string(),
  name: z.string(),
  description: z.string().optional(),
  matchContentType: z.string().optional(),
});
const PluginInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string().optional(),
  filePath: z.string(),
  error: z.string().nullable(),
  transformers: z.array(TransformerInfoSchema),
});

export const PluginsListContract = {
  input: z.object({}),
  output: z.object({
    plugins: z.array(PluginInfoSchema),
    dir: z.string(),
  }),
} as const;

export const PluginsReloadContract = {
  input: z.object({}),
  output: z.object({
    loaded: z.number().int(),
    errored: z.number().int(),
    dir: z.string(),
    plugins: z.array(PluginInfoSchema),
  }),
} as const;

export const PluginsOpenFolderContract = {
  input: z.object({}),
  output: z.object({ ok: z.boolean(), dir: z.string() }),
} as const;

export const PluginsApplyTransformerContract = {
  input: z.object({
    transformerId: z.string(),
    body: z.string(),
    contentType: z.string().nullable().optional(),
    headers: z.record(z.string()).optional(),
  }),
  output: z.discriminatedUnion('ok', [
    z.object({
      ok: z.literal(true),
      body: z.string(),
      contentType: z.string().nullable(),
    }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
} as const;

// Mock server — local HTTP server that answers matching requests with
// predefined responses (per-collection mocks). Status broadcast on change.
/** Local MCP server (Streamable HTTP on 127.0.0.1) started with the app. */
export const McpStatusContract = {
  input: z.object({}),
  output: z.object({
    running: z.boolean(),
    port: z.number().int().min(1).max(65535),
    url: z.string(),
    /** Bearer token agents must send (core/mcp/token.ts). Local only, never synced. */
    token: z.string(),
    error: z.string().optional(),
  }),
} as const;

/** Replace the MCP token. Agents using the old one must be added again. */
export const McpRotateTokenContract = {
  input: z.object({}),
  output: McpStatusContract.output,
} as const;

/** Everything the in-app MCP panel shows: status, tool docs, clients, call log. */
export const McpInfoContract = {
  input: z.object({}),
  output: z.object({
    status: McpStatusContract.output,
    tools: z.array(
      z.object({
        name: z.string(),
        title: z.string(),
        description: z.string(),
        inputSchema: z.record(z.unknown()),
        readOnly: z.boolean(),
        destructive: z.boolean(),
      }),
    ),
    clients: z.array(
      z.object({
        sessionId: z.string(),
        name: z.string(),
        version: z.string().nullable(),
        protocolVersion: z.string().nullable(),
        userAgent: z.string().nullable(),
        connectedAt: z.number(),
        lastSeenAt: z.number(),
        callCount: z.number().int(),
        closed: z.boolean(),
        active: z.boolean(),
      }),
    ),
    calls: z.array(
      z.object({
        id: z.number().int(),
        at: z.number(),
        sessionId: z.string().nullable(),
        clientName: z.string(),
        tool: z.string(),
        args: z.string(),
        ok: z.boolean(),
        error: z.string().nullable(),
        result: z.string().nullable(),
        durationMs: z.number(),
      }),
    ),
  }),
} as const;

export const McpClearActivityContract = {
  input: z.object({}),
  output: z.object({ ok: z.literal(true) }),
} as const;

export const MockStatusContract = {
  input: z.object({}),
  output: z.object({
    running: z.boolean(),
    port: z.number().int().min(1).max(65535),
    activeMockCount: z.number().int(),
    error: z.string().optional(),
  }),
} as const;
export const MockStartContract = {
  input: z.object({ port: z.number().int().min(1).max(65535).optional() }),
  output: z.object({
    running: z.boolean(),
    port: z.number().int().min(1).max(65535),
    error: z.string().optional(),
  }),
} as const;
export const MockStopContract = {
  input: z.object({}),
  output: z.object({ running: z.literal(false) }),
} as const;
/**
 * F3-03: the renderer names its active workspace (on start and on every
 * switch). The mock server serves only that workspace's enabled routes.
 */
export const MockSetWorkspaceContract = {
  input: z.object({ workspaceId: z.string().max(100).nullable() }),
  output: MockStatusContract.output,
} as const;

// WebSocket — persistent connection lives in main; messages are pushed back
// to the renderer via 'volt:event' with kind 'ws:message' or 'ws:state'.
export const WsOpenContract = {
  input: z.object({
    url: z.string(),
    headers: z.record(z.string()).optional(),
    protocols: z.array(z.string()).optional(),
  }),
  output: z.object({ connectionId: z.string(), ok: z.boolean(), error: z.string().optional() }),
} as const;
export const WsSendContract = {
  input: z.object({ connectionId: z.string(), text: z.string() }),
  output: z.object({ ok: z.boolean(), error: z.string().optional() }),
} as const;
export const WsCloseContract = {
  input: z.object({
    connectionId: z.string(),
    code: z.number().int().optional(),
    reason: z.string().optional(),
  }),
  output: z.object({ ok: z.boolean() }),
} as const;

// ─────────────────────────────────────────────────────────
// Workspaces (local DB)
// ─────────────────────────────────────────────────────────

export const WorkspaceListContract = {
  input: z.object({}),
  output: z.object({
    personal: z.array(Workspace),
    team: z.array(Workspace),
  }),
} as const;

export const WorkspaceCreateContract = {
  input: z.object({ name: z.string().min(1).max(120), teamId: uuid.optional() }),
  output: Workspace,
} as const;

// ─────────────────────────────────────────────────────────
// Desktop widget (macOS "Chita Quick Run")
// ─────────────────────────────────────────────────────────

export const WidgetFavoritesContract = {
  input: z.object({}),
  output: z.object({ requestIds: z.array(z.string()), supported: z.boolean() }),
} as const;

export const WidgetSetFavoriteContract = {
  input: z.object({ requestId: uuid, favorite: z.boolean() }),
  output: z.object({ requestIds: z.array(z.string()) }),
} as const;

export const WidgetReadyContract = {
  input: z.object({}),
  output: z.object({ ok: z.boolean() }),
} as const;

export const WidgetRunResultContract = {
  input: z.object({ runId: z.string().min(1).max(64), ok: z.boolean(), error: z.string().max(500).optional() }),
  output: z.object({ ok: z.boolean() }),
} as const;

/** Renderer's reply to an MCP chain operation (electron/core/mcp/chain-bridge.ts). */
export const McpChainResultContract = {
  input: z.object({
    callId: z.string().min(1).max(64),
    ok: z.boolean(),
    result: z.unknown().optional(),
    error: z.string().max(2000).optional(),
  }),
  output: z.object({ ok: z.boolean() }),
} as const;

export const WorkspaceRenameContract = {
  input: z.object({ id: uuid, name: z.string().min(1).max(120) }),
  output: Workspace,
} as const;

/** "Sync this workspace": upload a workspace made while signed out to the signed-in account. */
export const WorkspaceSyncContract = {
  input: z.object({ id: uuid }),
  output: Workspace,
} as const;

export const WorkspaceDeleteContract = {
  input: z.object({ id: uuid }),
  output: z.object({ deleted: z.boolean() }),
} as const;

// ─────────────────────────────────────────────────────────
// Collections
// ─────────────────────────────────────────────────────────

export const CollectionListContract = {
  input: z.object({ workspaceId: uuid }),
  output: z.array(Collection),
} as const;

export const CollectionCreateContract = {
  input: z.object({
    workspaceId: uuid,
    parentId: uuid.nullable(),
    name: z.string().min(1).max(200),
  }),
  output: Collection,
} as const;

export const CollectionUpdateContract = {
  input: z.object({
    id: uuid,
    name: z.string().min(1).max(200).optional(),
    parentId: uuid.nullable().optional(),
    description: z.string().max(200_000).optional(),
    sortOrder: z.number().int().optional(),
    variables: z.array(Variable).optional(),
    mocks: z.array(MockDefinition).optional(),
    auth: RequestAuth.optional(),
    headers: z.array(HeaderRow).optional(),
  }),
  output: Collection,
} as const;

export const CollectionDeleteContract = {
  input: z.object({ id: uuid }),
  output: z.object({ deleted: z.boolean() }),
} as const;

/** Deep-copy a collection (sub-folders + requests) next to the original. */
export const CollectionDuplicateContract = {
  input: z.object({ id: uuid }),
  output: Collection.nullable(),
} as const;

export const CollectionExportContract = {
  input: z.object({
    workspaceId: uuid,
    // If omitted, exports everything in the workspace under a synthetic root.
    collectionId: uuid.optional(),
    format: z.enum(['postman', 'insomnia', 'openapi', 'markdown', 'html']),
  }),
  output: z.object({
    success: z.boolean(),
    /** Absolute path of the written file on disk. */
    path: z.string().optional(),
    /** "User cancelled" when the save dialog was dismissed. */
    cancelled: z.boolean().optional(),
    errorMessage: z.string().optional(),
  }),
} as const;

// ─────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────

export const RequestListContract = {
  input: z.object({ workspaceId: uuid, collectionId: uuid.nullable().optional() }),
  output: z.array(ApiRequest),
} as const;

export const RequestGetContract = {
  input: z.object({ id: uuid }),
  output: ApiRequest,
} as const;

export const RequestCreateContract = {
  input: ApiRequest.omit({ id: true, revision: true }).partial({
    headers: true,
    queryParams: true,
    body: true,
    auth: true,
    sortOrder: true,
  }),
  output: ApiRequest,
} as const;

export const RequestUpdateContract = {
  input: ApiRequest.partial().required({ id: true }),
  output: ApiRequest,
} as const;

export const RequestDeleteContract = {
  input: z.object({ id: uuid }),
  output: z.object({ deleted: z.boolean() }),
} as const;

// ─────────────────────────────────────────────────────────
// Environments
// ─────────────────────────────────────────────────────────

export const EnvListContract = {
  input: z.object({ workspaceId: uuid }),
  output: z.array(Environment),
} as const;

export const EnvCreateContract = {
  input: z.object({ workspaceId: uuid, name: z.string().min(1).max(120) }),
  output: Environment,
} as const;

export const EnvUpdateContract = {
  input: Environment.partial().required({ id: true }),
  output: Environment,
} as const;

export const EnvDeleteContract = {
  input: z.object({ id: uuid }),
  output: z.object({ deleted: z.boolean() }),
} as const;

// "Active" env is a per-workspace local-only setting (not synced).
export const EnvSetActiveContract = {
  input: z.object({ workspaceId: uuid, environmentId: uuid.nullable() }),
  output: z.object({ ok: z.literal(true) }),
} as const;

export const EnvGetActiveContract = {
  input: z.object({ workspaceId: uuid }),
  output: z.object({ environmentId: uuid.nullable() }),
} as const;

// ─────────────────────────────────────────────────────────
// History
// ─────────────────────────────────────────────────────────

export const HistoryListContract = {
  input: z.object({
    workspaceId: uuid,
    limit: z.number().int().min(1).max(500).default(50),
    cursor: z.string().datetime().optional(),
    search: z.string().optional(),
  }),
  output: z.object({
    entries: z.array(HistoryEntry),
    nextCursor: z.string().datetime().nullable(),
  }),
} as const;

export const HistoryGetContract = {
  input: z.object({ id: uuid }),
  output: HistoryEntry.extend({
    responseHeaders: z.array(z.tuple([z.string(), z.string()])).nullable(),
    responseBodyBase64: z.string().nullable(),
    responseBodyTempFile: z.string().nullable(),
    responseContentType: z.string().nullable(),
    responseSizeBytes: z.number().int().nullable(),
  }),
} as const;

export const HistoryClearContract = {
  input: z.object({ workspaceId: uuid }),
  output: z.object({ cleared: z.number().int() }),
} as const;

// ─────────────────────────────────────────────────────────
// Auth (talks to backend on behalf of renderer)
// ─────────────────────────────────────────────────────────

export const AuthStatusContract = {
  input: z.object({}),
  output: z.object({
    loggedIn: z.boolean(),
    email: z.string().email().nullable(),
    name: z.string().nullable(),
  }),
} as const;

export const AuthLoginContract = {
  input: z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }),
  output: z.object({
    success: z.boolean(),
    errorMessage: z.string().optional(),
  }),
} as const;

export const AuthRegisterContract = {
  input: z.object({
    email: z.string().email(),
    name: z.string().min(1).max(120),
    password: z.string().min(8),
  }),
  output: z.object({
    success: z.boolean(),
    errorMessage: z.string().optional(),
  }),
} as const;

/** Google sign-in through the system browser; resolves when it ends either way. */
export const AuthGoogleContract = {
  input: z.object({}),
  output: z.object({
    success: z.boolean(),
    errorMessage: z.string().optional(),
  }),
} as const;

/** Stops a Google sign-in that is waiting for the browser. */
export const AuthGoogleCancelContract = {
  input: z.object({}),
  output: z.object({ ok: z.literal(true) }),
} as const;

export const AuthLogoutContract = {
  input: z.object({}),
  output: z.object({ ok: z.literal(true) }),
} as const;

// ─────────────────────────────────────────────────────────
// Sync
// ─────────────────────────────────────────────────────────

export const SyncStatusContract = {
  input: z.object({}),
  output: z.object({
    state: z.enum(['offline', 'syncing', 'synced', 'conflict', 'error']),
    lastSyncedAt: z.string().datetime().nullable(),
    pendingChanges: z.number().int(),
    errorMessage: z.string().optional(),
  }),
} as const;

export const SyncForceContract = {
  input: z.object({ workspaceId: uuid.optional() }),
  output: z.object({ started: z.boolean() }),
} as const;

// Local conflict log — populated by the sync engine when a pull overwrites
// a row that had unpushed local edits. The renderer reads this list to
// show the conflict banner + the resolution modal; restore re-applies the
// captured previousState as a fresh local edit so the next push wins.
const ConflictRowSchema = z.object({
  id: z.string(),
  workspaceId: uuid,
  table: z.enum(['collection', 'request', 'environment', 'globals', 'chain_board']),
  rowId: z.string(),
  previousState: z.unknown(),
  overwrittenByName: z.string(),
  overwrittenByUserId: z.string(),
  overwrittenAt: z.number().int(),
  dismissedAt: z.number().int().nullable(),
});

export const ConflictListContract = {
  input: z.object({ workspaceId: uuid }),
  output: z.array(ConflictRowSchema),
} as const;

export const ConflictDismissContract = {
  input: z.object({ id: z.string() }),
  output: z.object({ ok: z.literal(true) }),
} as const;

export const ConflictRestoreContract = {
  input: z.object({ id: z.string() }),
  output: z.object({
    ok: z.boolean(),
    error: z.string().optional(),
  }),
} as const;

// ─────────────────────────────────────────────────────────
// Import
// ─────────────────────────────────────────────────────────

export const ImportSourceContract = {
  input: z.object({
    workspaceId: uuid,
    source: z.enum(['postman', 'insomnia', 'openapi', 'curl', 'har']),
    // Either a file path on disk OR raw content (used for curl paste)
    filePath: z.string().optional(),
    content: z.string().optional(),
  }),
  output: z.object({
    success: z.boolean(),
    collectionId: uuid.optional(),
    requestId: uuid.optional(),
    summary: z.object({
      collections: z.number().int(),
      requests: z.number().int(),
      environments: z.number().int(),
      warnings: z.array(z.string()),
    }),
    errorMessage: z.string().optional(),
  }),
} as const;

// ─────────────────────────────────────────────────────────
// Misc
// ─────────────────────────────────────────────────────────

// Self-update from GitHub Releases (electron/core/update/updater.ts). Status
// changes are also pushed as `{ kind: 'update:status', status }` events.
export const UpdateStatusSchema = z.object({
  state: z.enum(['idle', 'checking', 'up-to-date', 'available', 'downloading', 'ready', 'error']),
  currentVersion: z.string(),
  latestVersion: z.string().optional(),
  releaseName: z.string().optional(),
  releaseUrl: z.string().optional(),
  releaseNotes: z.string().optional(),
  progress: z.number().optional(),
  error: z.string().optional(),
  lastCheckedAt: z.number().optional(),
  autoUpdate: z.boolean(),
  canInstall: z.boolean(),
});
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>;

export const UpdateGetStatusContract = { input: z.object({}), output: UpdateStatusSchema } as const;
export const UpdateCheckContract = { input: z.object({}), output: UpdateStatusSchema } as const;
export const UpdateDownloadContract = { input: z.object({}), output: UpdateStatusSchema } as const;
export const UpdateInstallContract = {
  input: z.object({}),
  output: z.object({ ok: z.boolean() }),
} as const;
export const UpdateSetAutoContract = {
  input: z.object({ enabled: z.boolean() }),
  output: UpdateStatusSchema,
} as const;

export const AppInfoContract = {
  input: z.object({}),
  output: z.object({
    version: z.string(),
    platform: z.enum(['macos', 'windows', 'linux']),
    dbPath: z.string(),
  }),
} as const;

export const OpenExternalContract = {
  input: z.object({ url: z.string().url() }),
  output: z.object({ ok: z.literal(true) }),
} as const;

export const ShowFilePickerContract = {
  input: z.object({
    filters: z.array(z.object({ name: z.string(), extensions: z.array(z.string()) })).optional(),
  }),
  output: z.object({
    cancelled: z.boolean(),
    filePath: z.string().optional(),
  }),
} as const;

export const ReadFileTextContract = {
  input: z.object({
    filePath: z.string(),
    /** Read at most this many bytes (default 4 MiB). Used by import preview. */
    maxBytes: z.number().int().positive().optional(),
  }),
  output: z.object({
    content: z.string(),
    truncated: z.boolean(),
    error: z.string().optional(),
  }),
} as const;

// ─────────────────────────────────────────────────────────
// Teams (proxied to backend on the user's behalf)
// ─────────────────────────────────────────────────────────

export const TeamListContract = {
  input: z.object({}),
  // Backend returns nested Prisma rows; keep loose since output isn't validated.
  output: z.array(z.any()),
} as const;

export const TeamCreateContract = {
  input: z.object({ name: z.string().min(1).max(120) }),
  output: z.any(),
} as const;

export const TeamInviteContract = {
  input: z.object({ teamId: uuid, email: z.string().email() }),
  output: z.any(),
} as const;

export const TeamAcceptInviteContract = {
  input: z.object({ code: z.string().min(1) }),
  output: z.any(),
} as const;

// ─────────────────────────────────────────────────────────
// Billing & audit log (proxied to backend)
// ─────────────────────────────────────────────────────────

export const TeamBillingContract = {
  input: z.object({ teamId: uuid }),
  // The backend returns plan, status, currentPeriodEnd, cancelAtPeriodEnd,
  // and a `configured` flag indicating whether the billing env vars are set.
  output: z.any(),
} as const;

export const TeamBillingCheckoutContract = {
  input: z.object({ teamId: uuid }),
  // Returns { url, sessionId }. The desktop handler opens `url` in the
  // default browser via shell.openExternal as a convenience.
  output: z.any(),
} as const;

export const TeamBillingPortalContract = {
  input: z.object({ teamId: uuid }),
  output: z.any(),
} as const;

export const TeamAuditLogContract = {
  input: z.object({ teamId: uuid, limit: z.number().int().optional() }),
  output: z.any(),
} as const;

// ─────────────────────────────────────────────────────────
// Globals — per workspace (F3-01). The shared list syncs and is edited only
// in GlobalsModal (`globals:get` / `globals:save`). `globals:set` and
// `globals:delete` (scripts, chain extracts, VarEditor, "On this device
// only" rows) change this device's values only and never sync.
// ─────────────────────────────────────────────────────────

const GlobalsScope = z.object({ workspaceId: z.string().min(1) });

/** Effective globals of the workspace: shared (enabled) overlaid by this device's values. */
export const GlobalsListContract = {
  input: GlobalsScope,
  output: z.record(z.string()),
} as const;

/** GlobalsModal: shared list (with this device's `localValue`) + device-only keys. */
export const GlobalsGetContract = {
  input: GlobalsScope,
  output: z.object({
    variables: z.array(Variable),
    localOnly: z.array(z.object({ key: z.string(), value: z.string() })),
  }),
} as const;

/** Explicit edit of the shared list (secret values and `localValue` stay on this device). */
export const GlobalsSaveContract = {
  input: GlobalsScope.extend({ variables: z.array(Variable).max(GLOBALS_MAX_VARIABLES) }),
  output: z.object({ ok: z.literal(true) }),
} as const;

export const GlobalsSetContract = {
  input: GlobalsScope.extend({ key: z.string().min(1), value: z.unknown() }),
  output: z.object({ ok: z.literal(true) }),
} as const;

export const GlobalsDeleteContract = {
  input: GlobalsScope.extend({ key: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
} as const;

// ─────────────────────────────────────────────────────────
// Chain boards (F3-02). Main owns the data (SQLite `chain_boards`, synced);
// the renderer keeps summaries plus at most 8 open boards. Boards are
// validated in main so a cap breach comes back as CHAIN_BOARD_TOO_LARGE.
// ─────────────────────────────────────────────────────────

export const ChainListContract = {
  input: z.object({ workspaceId: z.string().min(1) }),
  output: z.array(ChainSummarySchema),
} as const;

export const ChainGetContract = {
  input: z.object({ id: z.string().min(1) }),
  output: z
    .object({
      id: z.string(),
      workspaceId: z.string(),
      name: z.string(),
      board: z.unknown(),
      viewport: ChainViewport.nullable(),
      createdAt: z.number().int(),
      updatedAt: z.number().int(),
    })
    .nullable(),
} as const;

/**
 * `baseUpdatedAt` is the board's `updatedAt` when the renderer loaded it (or
 * last saved it). A pull that changed a clean row since then rejects the save
 * with CHAIN_STALE.
 */
export const ChainSaveContract = {
  input: z.object({
    id: z.string().min(1),
    name: z.string().optional(),
    board: z.unknown().optional(),
    baseUpdatedAt: z.number().int(),
  }),
  /** `localOnly`: the board is (still) kept on this device only after this save. */
  output: z.object({ updatedAt: z.number().int(), changed: z.boolean(), localOnly: z.boolean().optional() }),
} as const;

export const ChainCreateContract = {
  // `id`: a renderer placeholder board keeps its id when its first edit persists it.
  input: z.object({ workspaceId: z.string().min(1), name: z.string(), board: z.unknown().optional(),
    id: uuid.optional(),
    /** UI-NAV-01: group name; blank or null = ungrouped. */
    folder: z.string().max(CHAIN_FOLDER_MAX).nullable().optional(),
  }),
  output: ChainSummarySchema.extend({ createdAt: z.number().int() }),
} as const;

/** UI-NAV-01: move a chain into a group (null = ungrouped). Dirty for sync; the board JSON is untouched. */
export const ChainSetFolderContract = {
  input: z.object({ id: z.string().min(1), folder: z.string().max(CHAIN_FOLDER_MAX).nullable() }),
  output: z.object({ updatedAt: z.number().int(), changed: z.boolean(), localOnly: z.boolean().optional() }),
} as const;

export const ChainDeleteContract = {
  input: z.object({ id: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
} as const;

/** Local pan/zoom: never dirty, never synced, `updatedAt` unchanged. */
export const ChainSetViewportContract = {
  input: z.object({ id: z.string().min(1), viewport: ChainViewport }),
  output: z.object({ ok: z.literal(true) }),
} as const;

/** One-off hand-over of the pre-F3-02 localStorage boards (validated per chain in main). */
export const ChainImportLegacyContract = {
  input: z.object({ chains: z.array(z.unknown()).max(10_000) }),
  output: z.object({
    imported: z.number().int(),
    updated: z.number().int(),
    skipped: z.number().int(),
    /** Imported as a device-only copy (over the node/size caps or the 200-boards cap); not synced. */
    localOnly: z.number().int(),
    /** Entries not imported (not boards) or boards imported with damaged parts left out: the panel says so. */
    incomplete: z.number().int(),
    /** legacy chain id → board id, for every legacy chain known to main. */
    idMap: z.record(z.string()),
  }),
} as const;

const OAuth2ConfigSchema = z.object({
  grant: z.enum(['client_credentials', 'password', 'authorization_code']),
  tokenUrl: z.string(),
  authUrl: z.string().optional(),
  redirectUri: z.string().optional(),
  clientId: z.string(),
  clientSecret: z.string().optional(),
  scope: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  tokenCacheKey: z.string(),
});

export const OAuthEnsureTokenContract = {
  input: OAuth2ConfigSchema,
  output: z.object({
    ok: z.boolean(),
    accessToken: z.string().optional(),
    tokenType: z.string().optional(),
    expiresAt: z.number().optional(),
    error: z.string().optional(),
  }),
} as const;
export const OAuthGetAuthUrlContract = {
  input: OAuth2ConfigSchema,
  output: z.object({ url: z.string(), verifier: z.string() }),
} as const;
export const OAuthExchangeCodeContract = {
  input: OAuth2ConfigSchema.extend({
    code: z.string(),
    verifier: z.string(),
  }),
  output: z.object({
    ok: z.boolean(),
    accessToken: z.string().optional(),
    error: z.string().optional(),
  }),
} as const;

// Auto headers attached to every outgoing request unless overridden by the
// user's request headers (case-insensitive). Stored globally per-device.
const AutoHeaderSchema = z.object({
  key: z.string().min(1).max(200),
  value: z.string().max(2_000),
  enabled: z.boolean(),
  builtin: z.boolean().optional(),
  description: z.string().optional(),
});
export const AutoHeadersGetContract = {
  input: z.object({}),
  output: z.array(AutoHeaderSchema),
} as const;
export const AutoHeadersSetContract = {
  input: z.object({ items: z.array(AutoHeaderSchema) }),
  output: z.object({ ok: z.literal(true) }),
} as const;

// Network settings (Settings → Network): proxy and cookie jar. Per device,
// never synced. The proxy password is write-only: it goes to the keychain and
// only `hasPassword` comes back.
const ProxySettingsSchema = z.object({
  mode: z.enum(['off', 'system', 'custom']),
  url: z.string().max(2_000),
  username: z.string().max(500),
  bypass: z.string().max(4_000),
});
const NetworkSettingsOutput = z.object({
  proxy: ProxySettingsSchema.extend({ hasPassword: z.boolean() }),
  cookiesEnabled: z.boolean(),
});
export const NetworkGetContract = {
  input: z.object({}),
  output: NetworkSettingsOutput,
} as const;
export const NetworkSetContract = {
  input: z.object({
    // password: a string replaces it, null removes it, absent keeps it.
    proxy: ProxySettingsSchema.extend({ password: z.string().max(2_000).nullable().optional() }),
    cookiesEnabled: z.boolean(),
  }),
  output: z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), settings: NetworkSettingsOutput }),
    z.object({ ok: z.literal(false), error: z.string() }),
  ]),
} as const;

const StoredCookieSchema = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  hostOnly: z.boolean(),
  path: z.string(),
  secure: z.boolean(),
  httpOnly: z.boolean(),
  expiresAt: z.number().nullable(),
  createdAt: z.number(),
});
export const CookiesListContract = {
  input: z.object({}),
  output: z.array(StoredCookieSchema),
} as const;
export const CookiesDeleteContract = {
  // Only `domain`: every cookie of that domain.
  input: z.object({ domain: z.string(), name: z.string().optional(), path: z.string().optional() }),
  output: z.object({ removed: z.number().int() }),
} as const;
export const CookiesClearContract = {
  input: z.object({}),
  output: z.object({ ok: z.literal(true) }),
} as const;

// ─────────────────────────────────────────────────────────
// Channel registry — single source of truth for the bridge.
// The preload script reads this to build the typed window.volt API.
// ─────────────────────────────────────────────────────────

export const IPC = {
  'request:send': RequestSendContract,
  'request:cancel': RequestCancelContract,
  'response:saveBody': ResponseSaveBodyContract,
  'response:getBody': ResponseGetBodyContract,
  'response:release': ResponseReleaseContract,
  'response:save': ResponseSaveContract,
  'response:copy': ResponseCopyContract,

  'ws:open': WsOpenContract,
  'ws:send': WsSendContract,
  'ws:close': WsCloseContract,

  'grpc:loadProto': GrpcLoadProtoContract,
  'grpc:invoke': GrpcInvokeContract,
  'grpc:openStream': GrpcOpenStreamContract,
  'grpc:streamSend': GrpcStreamSendContract,
  'grpc:streamHalfClose': GrpcStreamHalfCloseContract,
  'grpc:streamClose': GrpcStreamCloseContract,

  'mcp:status': McpStatusContract,
  'mcp:info': McpInfoContract,
  'mcp:clearActivity': McpClearActivityContract,
  'mcp:rotateToken': McpRotateTokenContract,
  'mock:status': MockStatusContract,
  'mock:start': MockStartContract,
  'mock:stop': MockStopContract,
  'mock:setWorkspace': MockSetWorkspaceContract,

  'plugins:list': PluginsListContract,
  'plugins:reload': PluginsReloadContract,
  'plugins:openFolder': PluginsOpenFolderContract,
  'plugins:applyTransformer': PluginsApplyTransformerContract,

  'workspace:list': WorkspaceListContract,
  'workspace:create': WorkspaceCreateContract,
  'workspace:rename': WorkspaceRenameContract,
  'workspace:sync': WorkspaceSyncContract,
  'workspace:delete': WorkspaceDeleteContract,

  'collection:list': CollectionListContract,
  'collection:create': CollectionCreateContract,
  'collection:update': CollectionUpdateContract,
  'collection:delete': CollectionDeleteContract,
  'collection:duplicate': CollectionDuplicateContract,
  'collection:export': CollectionExportContract,

  'apiRequest:list': RequestListContract,
  'apiRequest:get': RequestGetContract,
  'apiRequest:create': RequestCreateContract,
  'apiRequest:update': RequestUpdateContract,
  'apiRequest:delete': RequestDeleteContract,

  'env:list': EnvListContract,
  'env:create': EnvCreateContract,
  'env:update': EnvUpdateContract,
  'env:delete': EnvDeleteContract,
  'env:setActive': EnvSetActiveContract,
  'env:getActive': EnvGetActiveContract,

  'history:list': HistoryListContract,
  'history:get': HistoryGetContract,
  'history:clear': HistoryClearContract,

  'auth:status': AuthStatusContract,
  'auth:login': AuthLoginContract,
  'auth:register': AuthRegisterContract,
  'auth:logout': AuthLogoutContract,
  'auth:google': AuthGoogleContract,
  'auth:googleCancel': AuthGoogleCancelContract,

  'team:list': TeamListContract,
  'team:create': TeamCreateContract,
  'team:invite': TeamInviteContract,
  'team:acceptInvite': TeamAcceptInviteContract,
  'team:billing': TeamBillingContract,
  'team:billingCheckout': TeamBillingCheckoutContract,
  'team:billingPortal': TeamBillingPortalContract,
  'team:auditLog': TeamAuditLogContract,

  'widget:favorites': WidgetFavoritesContract,
  'widget:setFavorite': WidgetSetFavoriteContract,
  'widget:ready': WidgetReadyContract,
  'widget:runResult': WidgetRunResultContract,
  'mcp:chainResult': McpChainResultContract,

  'globals:list': GlobalsListContract,
  'globals:get': GlobalsGetContract,
  'globals:save': GlobalsSaveContract,
  'globals:set': GlobalsSetContract,
  'globals:delete': GlobalsDeleteContract,

  'chain:list': ChainListContract,
  'chain:get': ChainGetContract,
  'chain:save': ChainSaveContract,
  'chain:create': ChainCreateContract,
  'chain:setFolder': ChainSetFolderContract,
  'chain:delete': ChainDeleteContract,
  'chain:setViewport': ChainSetViewportContract,
  'chain:importLegacy': ChainImportLegacyContract,

  'oauth:ensureToken': OAuthEnsureTokenContract,
  'oauth:getAuthUrl': OAuthGetAuthUrlContract,
  'oauth:exchangeCode': OAuthExchangeCodeContract,

  'autoHeaders:get': AutoHeadersGetContract,
  'autoHeaders:set': AutoHeadersSetContract,
  'network:get': NetworkGetContract,
  'network:set': NetworkSetContract,
  'cookies:list': CookiesListContract,
  'cookies:delete': CookiesDeleteContract,
  'cookies:clear': CookiesClearContract,

  'sync:status': SyncStatusContract,
  'sync:force': SyncForceContract,

  'conflict:list': ConflictListContract,
  'conflict:dismiss': ConflictDismissContract,
  'conflict:restore': ConflictRestoreContract,

  'import:source': ImportSourceContract,

  'app:info': AppInfoContract,
  'update:status': UpdateGetStatusContract,
  'update:check': UpdateCheckContract,
  'update:download': UpdateDownloadContract,
  'update:install': UpdateInstallContract,
  'update:setAuto': UpdateSetAutoContract,
  'app:openExternal': OpenExternalContract,
  'app:showFilePicker': ShowFilePickerContract,
  'app:readFileText': ReadFileTextContract,
} as const;

export type IpcChannel = keyof typeof IPC;
export type IpcInput<C extends IpcChannel> = z.infer<(typeof IPC)[C]['input']>;
export type IpcOutput<C extends IpcChannel> = z.infer<(typeof IPC)[C]['output']>;

// ─────────────────────────────────────────────────────────
// Push-from-main events (one-way: main → renderer)
// Examples: "your sync state changed", "a conflict was detected"
// ─────────────────────────────────────────────────────────

export const SyncStateChangedEvent = z.object({
  type: z.literal('sync:stateChanged'),
  state: z.enum(['offline', 'syncing', 'synced', 'conflict', 'error']),
  pendingChanges: z.number().int(),
});

export const ConflictDetectedEvent = z.object({
  type: z.literal('sync:conflictDetected'),
  workspaceId: z.string().uuid(),
  rowId: z.string().uuid(),
  table: z.enum(['collection', 'request', 'environment']),
  overwrittenByName: z.string(),
});

export const DataChangedEvent = z.object({
  // Fired whenever local DB changes (push, pull, or local edit).
  // Renderer invalidates relevant TanStack Query keys.
  type: z.literal('data:changed'),
  table: z.enum(['collection', 'request', 'environment', 'workspace']),
  workspaceId: z.string().uuid().optional(),
});

export const MainEvent = z.discriminatedUnion('type', [
  SyncStateChangedEvent,
  ConflictDetectedEvent,
  DataChangedEvent,
]);
export type MainEvent = z.infer<typeof MainEvent>;
