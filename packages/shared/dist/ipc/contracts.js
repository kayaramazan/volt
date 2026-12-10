"use strict";
// IPC contract registry.
// Every channel between renderer and main is declared here with input/output
// Zod schemas. The preload script uses this list to auto-generate a typed
// window.volt API for the renderer.
//
// Naming convention: <domain>:<verb>  (e.g., "request:send", "collection:list")
Object.defineProperty(exports, "__esModule", { value: true });
exports.EnvCreateContract = exports.EnvListContract = exports.RequestDeleteContract = exports.RequestUpdateContract = exports.RequestCreateContract = exports.RequestGetContract = exports.RequestListContract = exports.CollectionExportContract = exports.CollectionDuplicateContract = exports.CollectionDeleteContract = exports.CollectionUpdateContract = exports.CollectionCreateContract = exports.CollectionListContract = exports.WorkspaceDeleteContract = exports.WorkspaceRenameContract = exports.McpChainResultContract = exports.WidgetRunResultContract = exports.WidgetReadyContract = exports.WidgetSetFavoriteContract = exports.WidgetFavoritesContract = exports.WorkspaceCreateContract = exports.WorkspaceListContract = exports.WsCloseContract = exports.WsSendContract = exports.WsOpenContract = exports.MockSetWorkspaceContract = exports.MockStopContract = exports.MockStartContract = exports.MockStatusContract = exports.McpClearActivityContract = exports.McpInfoContract = exports.McpRotateTokenContract = exports.McpStatusContract = exports.PluginsApplyTransformerContract = exports.PluginsOpenFolderContract = exports.PluginsReloadContract = exports.PluginsListContract = exports.GrpcStreamCloseContract = exports.GrpcStreamHalfCloseContract = exports.GrpcStreamSendContract = exports.GrpcOpenStreamContract = exports.GrpcInvokeContract = exports.GrpcLoadProtoContract = exports.ResponseCopyContract = exports.ResponseSaveContract = exports.ResponseReleaseContract = exports.ResponseGetBodyContract = exports.ResponseSaveBodyContract = exports.RequestCancelContract = exports.RequestSendContract = void 0;
exports.OAuthGetAuthUrlContract = exports.OAuthEnsureTokenContract = exports.ChainImportLegacyContract = exports.ChainSetViewportContract = exports.ChainDeleteContract = exports.ChainSetFolderContract = exports.ChainCreateContract = exports.ChainSaveContract = exports.ChainGetContract = exports.ChainListContract = exports.GlobalsDeleteContract = exports.GlobalsSetContract = exports.GlobalsSaveContract = exports.GlobalsGetContract = exports.GlobalsListContract = exports.TeamAuditLogContract = exports.TeamBillingPortalContract = exports.TeamBillingCheckoutContract = exports.TeamBillingContract = exports.TeamAcceptInviteContract = exports.TeamInviteContract = exports.TeamCreateContract = exports.TeamListContract = exports.ReadFileTextContract = exports.ShowFilePickerContract = exports.OpenExternalContract = exports.AppInfoContract = exports.UpdateSetAutoContract = exports.UpdateInstallContract = exports.UpdateDownloadContract = exports.UpdateCheckContract = exports.UpdateGetStatusContract = exports.UpdateStatusSchema = exports.ImportSourceContract = exports.ConflictRestoreContract = exports.ConflictDismissContract = exports.ConflictListContract = exports.SyncForceContract = exports.SyncStatusContract = exports.AuthLogoutContract = exports.AuthRegisterContract = exports.AuthLoginContract = exports.AuthStatusContract = exports.HistoryClearContract = exports.HistoryGetContract = exports.HistoryListContract = exports.EnvGetActiveContract = exports.EnvSetActiveContract = exports.EnvDeleteContract = exports.EnvUpdateContract = void 0;
exports.MainEvent = exports.DataChangedEvent = exports.ConflictDetectedEvent = exports.SyncStateChangedEvent = exports.IPC = exports.CookiesClearContract = exports.CookiesDeleteContract = exports.CookiesListContract = exports.NetworkSetContract = exports.NetworkGetContract = exports.AutoHeadersSetContract = exports.AutoHeadersGetContract = exports.OAuthExchangeCodeContract = void 0;
const zod_1 = require("zod");
const index_1 = require("../index");
const uuid = zod_1.z.string().uuid();
// ─────────────────────────────────────────────────────────
// Request execution
// ─────────────────────────────────────────────────────────
exports.RequestSendContract = {
    input: index_1.SendRequestInput,
    output: index_1.SendRequestOutput,
};
exports.RequestCancelContract = {
    input: zod_1.z.object({ inFlightId: zod_1.z.string() }),
    output: zod_1.z.object({ cancelled: zod_1.z.boolean() }),
};
// Save the body of the last response to a user-chosen file. Caller passes
// either base64-encoded body (small responses) or a temp file path (large
// responses that were streamed to disk).
exports.ResponseSaveBodyContract = {
    input: zod_1.z
        .object({
        defaultName: zod_1.z.string(),
        contentBase64: zod_1.z.string().nullable().optional(),
        tempPath: zod_1.z.string().nullable().optional(),
    })
        .refine((d) => Boolean(d.contentBase64) || Boolean(d.tempPath), {
        message: 'Either contentBase64 or tempPath must be provided',
    }),
    output: zod_1.z.object({
        success: zod_1.z.boolean(),
        cancelled: zod_1.z.boolean().optional(),
        path: zod_1.z.string().optional(),
        errorMessage: zod_1.z.string().optional(),
    }),
};
// Response bodies live in the main process (F0.5 P-02). The renderer asks for
// the displayed tab's body by responseId; main answers from its LRU, then the
// history row, else `evicted`. `format: true` returns a re-indented copy of a
// large JSON/XML body (`formatted: false` + empty text when it can't).
exports.ResponseGetBodyContract = {
    input: zod_1.z.object({ responseId: zod_1.z.string().min(1), format: zod_1.z.boolean().optional() }),
    output: index_1.ResponseBodyPayload,
};
// Drop a body from the main-process cache (tab closed / replaced), or all of
// them (workspace switch).
exports.ResponseReleaseContract = {
    input: zod_1.z.object({ responseId: zod_1.z.string().min(1).optional(), all: zod_1.z.boolean().optional() }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
// Save / copy from the original bytes held in main.
exports.ResponseSaveContract = {
    input: zod_1.z.object({ responseId: zod_1.z.string().min(1), defaultName: zod_1.z.string() }),
    output: exports.ResponseSaveBodyContract.output,
};
exports.ResponseCopyContract = {
    input: zod_1.z.object({ responseId: zod_1.z.string().min(1) }),
    output: zod_1.z.object({ ok: zod_1.z.boolean(), errorMessage: zod_1.z.string().optional() }),
};
// gRPC — proto loading + unary call. Streaming + reflection come in a
// follow-up milestone. The proto file is referenced by absolute path on
// disk; the renderer picks it via a file dialog and stores the path on the
// request's body.
exports.GrpcLoadProtoContract = {
    input: zod_1.z.object({ protoPath: zod_1.z.string().min(1) }),
    output: zod_1.z.object({
        ok: zod_1.z.boolean(),
        services: zod_1.z
            .array(zod_1.z.object({
            name: zod_1.z.string(),
            methods: zod_1.z.array(zod_1.z.object({
                name: zod_1.z.string(),
                requestStream: zod_1.z.boolean(),
                responseStream: zod_1.z.boolean(),
                requestType: zod_1.z.string(),
                responseType: zod_1.z.string(),
            })),
        }))
            .default([]),
        error: zod_1.z.string().optional(),
    }),
};
exports.GrpcInvokeContract = {
    input: zod_1.z.object({
        address: zod_1.z.string().min(1),
        protoPath: zod_1.z.string().min(1),
        service: zod_1.z.string().min(1),
        method: zod_1.z.string().min(1),
        message: zod_1.z.string().default('{}'),
        metadata: zod_1.z.record(zod_1.z.string()).optional(),
        timeoutMs: zod_1.z.number().int().min(0).optional(),
    }),
    output: zod_1.z.discriminatedUnion('ok', [
        zod_1.z.object({
            ok: zod_1.z.literal(true),
            response: zod_1.z.unknown(),
            durationMs: zod_1.z.number(),
        }),
        zod_1.z.object({
            ok: zod_1.z.literal(false),
            errorCode: zod_1.z.string(),
            errorMessage: zod_1.z.string(),
            durationMs: zod_1.z.number(),
        }),
    ]),
};
// Streaming RPCs — open returns a connectionId; the renderer drives further
// sends via grpc:streamSend / grpc:streamHalfClose and tears down via
// grpc:streamClose. Server → client messages and state changes are pushed
// back as `grpc:stream:message` / `grpc:stream:state` events.
exports.GrpcOpenStreamContract = {
    input: zod_1.z.object({
        address: zod_1.z.string().min(1),
        protoPath: zod_1.z.string().min(1),
        service: zod_1.z.string().min(1),
        method: zod_1.z.string().min(1),
        message: zod_1.z.string().optional(),
        metadata: zod_1.z.record(zod_1.z.string()).optional(),
    }),
    output: zod_1.z.discriminatedUnion('ok', [
        zod_1.z.object({
            ok: zod_1.z.literal(true),
            connectionId: zod_1.z.string(),
            mode: zod_1.z.enum(['server', 'client', 'bidi']),
        }),
        zod_1.z.object({
            ok: zod_1.z.literal(false),
            errorCode: zod_1.z.string(),
            errorMessage: zod_1.z.string(),
        }),
    ]),
};
exports.GrpcStreamSendContract = {
    input: zod_1.z.object({ connectionId: zod_1.z.string(), message: zod_1.z.string() }),
    output: zod_1.z.object({ ok: zod_1.z.boolean(), error: zod_1.z.string().optional() }),
};
exports.GrpcStreamHalfCloseContract = {
    input: zod_1.z.object({ connectionId: zod_1.z.string() }),
    output: zod_1.z.object({ ok: zod_1.z.boolean(), error: zod_1.z.string().optional() }),
};
exports.GrpcStreamCloseContract = {
    input: zod_1.z.object({ connectionId: zod_1.z.string() }),
    output: zod_1.z.object({ ok: zod_1.z.boolean() }),
};
// Plugin runtime — discovers user-supplied .js files under the plugins
// folder, evaluates each in its own vm context, and exposes registered
// response-body transformers. UI surfaces include a Plugins modal (list +
// reload + open folder) and a Transform dropdown in the response viewer.
const TransformerInfoSchema = zod_1.z.object({
    id: zod_1.z.string(),
    pluginId: zod_1.z.string(),
    localId: zod_1.z.string(),
    name: zod_1.z.string(),
    description: zod_1.z.string().optional(),
    matchContentType: zod_1.z.string().optional(),
});
const PluginInfoSchema = zod_1.z.object({
    id: zod_1.z.string(),
    name: zod_1.z.string(),
    version: zod_1.z.string().optional(),
    filePath: zod_1.z.string(),
    error: zod_1.z.string().nullable(),
    transformers: zod_1.z.array(TransformerInfoSchema),
});
exports.PluginsListContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        plugins: zod_1.z.array(PluginInfoSchema),
        dir: zod_1.z.string(),
    }),
};
exports.PluginsReloadContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        loaded: zod_1.z.number().int(),
        errored: zod_1.z.number().int(),
        dir: zod_1.z.string(),
        plugins: zod_1.z.array(PluginInfoSchema),
    }),
};
exports.PluginsOpenFolderContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ ok: zod_1.z.boolean(), dir: zod_1.z.string() }),
};
exports.PluginsApplyTransformerContract = {
    input: zod_1.z.object({
        transformerId: zod_1.z.string(),
        body: zod_1.z.string(),
        contentType: zod_1.z.string().nullable().optional(),
        headers: zod_1.z.record(zod_1.z.string()).optional(),
    }),
    output: zod_1.z.discriminatedUnion('ok', [
        zod_1.z.object({
            ok: zod_1.z.literal(true),
            body: zod_1.z.string(),
            contentType: zod_1.z.string().nullable(),
        }),
        zod_1.z.object({ ok: zod_1.z.literal(false), error: zod_1.z.string() }),
    ]),
};
// Mock server — local HTTP server that answers matching requests with
// predefined responses (per-collection mocks). Status broadcast on change.
/** Local MCP server (Streamable HTTP on 127.0.0.1) started with the app. */
exports.McpStatusContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        running: zod_1.z.boolean(),
        port: zod_1.z.number().int().min(1).max(65535),
        url: zod_1.z.string(),
        /** Bearer token agents must send (core/mcp/token.ts). Local only, never synced. */
        token: zod_1.z.string(),
        error: zod_1.z.string().optional(),
    }),
};
/** Replace the MCP token. Agents using the old one must be added again. */
exports.McpRotateTokenContract = {
    input: zod_1.z.object({}),
    output: exports.McpStatusContract.output,
};
/** Everything the in-app MCP panel shows: status, tool docs, clients, call log. */
exports.McpInfoContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        status: exports.McpStatusContract.output,
        tools: zod_1.z.array(zod_1.z.object({
            name: zod_1.z.string(),
            title: zod_1.z.string(),
            description: zod_1.z.string(),
            inputSchema: zod_1.z.record(zod_1.z.unknown()),
            readOnly: zod_1.z.boolean(),
            destructive: zod_1.z.boolean(),
        })),
        clients: zod_1.z.array(zod_1.z.object({
            sessionId: zod_1.z.string(),
            name: zod_1.z.string(),
            version: zod_1.z.string().nullable(),
            protocolVersion: zod_1.z.string().nullable(),
            userAgent: zod_1.z.string().nullable(),
            connectedAt: zod_1.z.number(),
            lastSeenAt: zod_1.z.number(),
            callCount: zod_1.z.number().int(),
            closed: zod_1.z.boolean(),
            active: zod_1.z.boolean(),
        })),
        calls: zod_1.z.array(zod_1.z.object({
            id: zod_1.z.number().int(),
            at: zod_1.z.number(),
            sessionId: zod_1.z.string().nullable(),
            clientName: zod_1.z.string(),
            tool: zod_1.z.string(),
            args: zod_1.z.string(),
            ok: zod_1.z.boolean(),
            error: zod_1.z.string().nullable(),
            result: zod_1.z.string().nullable(),
            durationMs: zod_1.z.number(),
        })),
    }),
};
exports.McpClearActivityContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
exports.MockStatusContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        running: zod_1.z.boolean(),
        port: zod_1.z.number().int().min(1).max(65535),
        activeMockCount: zod_1.z.number().int(),
        error: zod_1.z.string().optional(),
    }),
};
exports.MockStartContract = {
    input: zod_1.z.object({ port: zod_1.z.number().int().min(1).max(65535).optional() }),
    output: zod_1.z.object({
        running: zod_1.z.boolean(),
        port: zod_1.z.number().int().min(1).max(65535),
        error: zod_1.z.string().optional(),
    }),
};
exports.MockStopContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ running: zod_1.z.literal(false) }),
};
/**
 * F3-03: the renderer names its active workspace (on start and on every
 * switch). The mock server serves only that workspace's enabled routes.
 */
exports.MockSetWorkspaceContract = {
    input: zod_1.z.object({ workspaceId: zod_1.z.string().max(100).nullable() }),
    output: exports.MockStatusContract.output,
};
// WebSocket — persistent connection lives in main; messages are pushed back
// to the renderer via 'volt:event' with kind 'ws:message' or 'ws:state'.
exports.WsOpenContract = {
    input: zod_1.z.object({
        url: zod_1.z.string(),
        headers: zod_1.z.record(zod_1.z.string()).optional(),
        protocols: zod_1.z.array(zod_1.z.string()).optional(),
    }),
    output: zod_1.z.object({ connectionId: zod_1.z.string(), ok: zod_1.z.boolean(), error: zod_1.z.string().optional() }),
};
exports.WsSendContract = {
    input: zod_1.z.object({ connectionId: zod_1.z.string(), text: zod_1.z.string() }),
    output: zod_1.z.object({ ok: zod_1.z.boolean(), error: zod_1.z.string().optional() }),
};
exports.WsCloseContract = {
    input: zod_1.z.object({
        connectionId: zod_1.z.string(),
        code: zod_1.z.number().int().optional(),
        reason: zod_1.z.string().optional(),
    }),
    output: zod_1.z.object({ ok: zod_1.z.boolean() }),
};
// ─────────────────────────────────────────────────────────
// Workspaces (local DB)
// ─────────────────────────────────────────────────────────
exports.WorkspaceListContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        personal: zod_1.z.array(index_1.Workspace),
        team: zod_1.z.array(index_1.Workspace),
    }),
};
exports.WorkspaceCreateContract = {
    input: zod_1.z.object({ name: zod_1.z.string().min(1).max(120), teamId: uuid.optional() }),
    output: index_1.Workspace,
};
// ─────────────────────────────────────────────────────────
// Desktop widget (macOS "Chita Quick Run")
// ─────────────────────────────────────────────────────────
exports.WidgetFavoritesContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ requestIds: zod_1.z.array(zod_1.z.string()), supported: zod_1.z.boolean() }),
};
exports.WidgetSetFavoriteContract = {
    input: zod_1.z.object({ requestId: uuid, favorite: zod_1.z.boolean() }),
    output: zod_1.z.object({ requestIds: zod_1.z.array(zod_1.z.string()) }),
};
exports.WidgetReadyContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ ok: zod_1.z.boolean() }),
};
exports.WidgetRunResultContract = {
    input: zod_1.z.object({ runId: zod_1.z.string().min(1).max(64), ok: zod_1.z.boolean(), error: zod_1.z.string().max(500).optional() }),
    output: zod_1.z.object({ ok: zod_1.z.boolean() }),
};
/** Renderer's reply to an MCP chain operation (electron/core/mcp/chain-bridge.ts). */
exports.McpChainResultContract = {
    input: zod_1.z.object({
        callId: zod_1.z.string().min(1).max(64),
        ok: zod_1.z.boolean(),
        result: zod_1.z.unknown().optional(),
        error: zod_1.z.string().max(2000).optional(),
    }),
    output: zod_1.z.object({ ok: zod_1.z.boolean() }),
};
exports.WorkspaceRenameContract = {
    input: zod_1.z.object({ id: uuid, name: zod_1.z.string().min(1).max(120) }),
    output: index_1.Workspace,
};
exports.WorkspaceDeleteContract = {
    input: zod_1.z.object({ id: uuid }),
    output: zod_1.z.object({ deleted: zod_1.z.boolean() }),
};
// ─────────────────────────────────────────────────────────
// Collections
// ─────────────────────────────────────────────────────────
exports.CollectionListContract = {
    input: zod_1.z.object({ workspaceId: uuid }),
    output: zod_1.z.array(index_1.Collection),
};
exports.CollectionCreateContract = {
    input: zod_1.z.object({
        workspaceId: uuid,
        parentId: uuid.nullable(),
        name: zod_1.z.string().min(1).max(200),
    }),
    output: index_1.Collection,
};
exports.CollectionUpdateContract = {
    input: zod_1.z.object({
        id: uuid,
        name: zod_1.z.string().min(1).max(200).optional(),
        parentId: uuid.nullable().optional(),
        description: zod_1.z.string().max(200_000).optional(),
        sortOrder: zod_1.z.number().int().optional(),
        variables: zod_1.z.array(index_1.Variable).optional(),
        mocks: zod_1.z.array(index_1.MockDefinition).optional(),
        auth: index_1.RequestAuth.optional(),
        headers: zod_1.z.array(index_1.HeaderRow).optional(),
    }),
    output: index_1.Collection,
};
exports.CollectionDeleteContract = {
    input: zod_1.z.object({ id: uuid }),
    output: zod_1.z.object({ deleted: zod_1.z.boolean() }),
};
/** Deep-copy a collection (sub-folders + requests) next to the original. */
exports.CollectionDuplicateContract = {
    input: zod_1.z.object({ id: uuid }),
    output: index_1.Collection.nullable(),
};
exports.CollectionExportContract = {
    input: zod_1.z.object({
        workspaceId: uuid,
        // If omitted, exports everything in the workspace under a synthetic root.
        collectionId: uuid.optional(),
        format: zod_1.z.enum(['postman', 'insomnia', 'openapi', 'markdown', 'html']),
    }),
    output: zod_1.z.object({
        success: zod_1.z.boolean(),
        /** Absolute path of the written file on disk. */
        path: zod_1.z.string().optional(),
        /** "User cancelled" when the save dialog was dismissed. */
        cancelled: zod_1.z.boolean().optional(),
        errorMessage: zod_1.z.string().optional(),
    }),
};
// ─────────────────────────────────────────────────────────
// Requests
// ─────────────────────────────────────────────────────────
exports.RequestListContract = {
    input: zod_1.z.object({ workspaceId: uuid, collectionId: uuid.nullable().optional() }),
    output: zod_1.z.array(index_1.ApiRequest),
};
exports.RequestGetContract = {
    input: zod_1.z.object({ id: uuid }),
    output: index_1.ApiRequest,
};
exports.RequestCreateContract = {
    input: index_1.ApiRequest.omit({ id: true, revision: true }).partial({
        headers: true,
        queryParams: true,
        body: true,
        auth: true,
        sortOrder: true,
    }),
    output: index_1.ApiRequest,
};
exports.RequestUpdateContract = {
    input: index_1.ApiRequest.partial().required({ id: true }),
    output: index_1.ApiRequest,
};
exports.RequestDeleteContract = {
    input: zod_1.z.object({ id: uuid }),
    output: zod_1.z.object({ deleted: zod_1.z.boolean() }),
};
// ─────────────────────────────────────────────────────────
// Environments
// ─────────────────────────────────────────────────────────
exports.EnvListContract = {
    input: zod_1.z.object({ workspaceId: uuid }),
    output: zod_1.z.array(index_1.Environment),
};
exports.EnvCreateContract = {
    input: zod_1.z.object({ workspaceId: uuid, name: zod_1.z.string().min(1).max(120) }),
    output: index_1.Environment,
};
exports.EnvUpdateContract = {
    input: index_1.Environment.partial().required({ id: true }),
    output: index_1.Environment,
};
exports.EnvDeleteContract = {
    input: zod_1.z.object({ id: uuid }),
    output: zod_1.z.object({ deleted: zod_1.z.boolean() }),
};
// "Active" env is a per-workspace local-only setting (not synced).
exports.EnvSetActiveContract = {
    input: zod_1.z.object({ workspaceId: uuid, environmentId: uuid.nullable() }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
exports.EnvGetActiveContract = {
    input: zod_1.z.object({ workspaceId: uuid }),
    output: zod_1.z.object({ environmentId: uuid.nullable() }),
};
// ─────────────────────────────────────────────────────────
// History
// ─────────────────────────────────────────────────────────
exports.HistoryListContract = {
    input: zod_1.z.object({
        workspaceId: uuid,
        limit: zod_1.z.number().int().min(1).max(500).default(50),
        cursor: zod_1.z.string().datetime().optional(),
        search: zod_1.z.string().optional(),
    }),
    output: zod_1.z.object({
        entries: zod_1.z.array(index_1.HistoryEntry),
        nextCursor: zod_1.z.string().datetime().nullable(),
    }),
};
exports.HistoryGetContract = {
    input: zod_1.z.object({ id: uuid }),
    output: index_1.HistoryEntry.extend({
        responseHeaders: zod_1.z.array(zod_1.z.tuple([zod_1.z.string(), zod_1.z.string()])).nullable(),
        responseBodyBase64: zod_1.z.string().nullable(),
        responseBodyTempFile: zod_1.z.string().nullable(),
        responseContentType: zod_1.z.string().nullable(),
        responseSizeBytes: zod_1.z.number().int().nullable(),
    }),
};
exports.HistoryClearContract = {
    input: zod_1.z.object({ workspaceId: uuid }),
    output: zod_1.z.object({ cleared: zod_1.z.number().int() }),
};
// ─────────────────────────────────────────────────────────
// Auth (talks to backend on behalf of renderer)
// ─────────────────────────────────────────────────────────
exports.AuthStatusContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        loggedIn: zod_1.z.boolean(),
        email: zod_1.z.string().email().nullable(),
        name: zod_1.z.string().nullable(),
    }),
};
exports.AuthLoginContract = {
    input: zod_1.z.object({
        email: zod_1.z.string().email(),
        password: zod_1.z.string().min(1),
    }),
    output: zod_1.z.object({
        success: zod_1.z.boolean(),
        errorMessage: zod_1.z.string().optional(),
    }),
};
exports.AuthRegisterContract = {
    input: zod_1.z.object({
        email: zod_1.z.string().email(),
        name: zod_1.z.string().min(1).max(120),
        password: zod_1.z.string().min(8),
    }),
    output: zod_1.z.object({
        success: zod_1.z.boolean(),
        errorMessage: zod_1.z.string().optional(),
    }),
};
exports.AuthLogoutContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
// ─────────────────────────────────────────────────────────
// Sync
// ─────────────────────────────────────────────────────────
exports.SyncStatusContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        state: zod_1.z.enum(['offline', 'syncing', 'synced', 'conflict', 'error']),
        lastSyncedAt: zod_1.z.string().datetime().nullable(),
        pendingChanges: zod_1.z.number().int(),
        errorMessage: zod_1.z.string().optional(),
    }),
};
exports.SyncForceContract = {
    input: zod_1.z.object({ workspaceId: uuid.optional() }),
    output: zod_1.z.object({ started: zod_1.z.boolean() }),
};
// Local conflict log — populated by the sync engine when a pull overwrites
// a row that had unpushed local edits. The renderer reads this list to
// show the conflict banner + the resolution modal; restore re-applies the
// captured previousState as a fresh local edit so the next push wins.
const ConflictRowSchema = zod_1.z.object({
    id: zod_1.z.string(),
    workspaceId: uuid,
    table: zod_1.z.enum(['collection', 'request', 'environment', 'globals', 'chain_board']),
    rowId: zod_1.z.string(),
    previousState: zod_1.z.unknown(),
    overwrittenByName: zod_1.z.string(),
    overwrittenByUserId: zod_1.z.string(),
    overwrittenAt: zod_1.z.number().int(),
    dismissedAt: zod_1.z.number().int().nullable(),
});
exports.ConflictListContract = {
    input: zod_1.z.object({ workspaceId: uuid }),
    output: zod_1.z.array(ConflictRowSchema),
};
exports.ConflictDismissContract = {
    input: zod_1.z.object({ id: zod_1.z.string() }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
exports.ConflictRestoreContract = {
    input: zod_1.z.object({ id: zod_1.z.string() }),
    output: zod_1.z.object({
        ok: zod_1.z.boolean(),
        error: zod_1.z.string().optional(),
    }),
};
// ─────────────────────────────────────────────────────────
// Import
// ─────────────────────────────────────────────────────────
exports.ImportSourceContract = {
    input: zod_1.z.object({
        workspaceId: uuid,
        source: zod_1.z.enum(['postman', 'insomnia', 'openapi', 'curl', 'har']),
        // Either a file path on disk OR raw content (used for curl paste)
        filePath: zod_1.z.string().optional(),
        content: zod_1.z.string().optional(),
    }),
    output: zod_1.z.object({
        success: zod_1.z.boolean(),
        collectionId: uuid.optional(),
        requestId: uuid.optional(),
        summary: zod_1.z.object({
            collections: zod_1.z.number().int(),
            requests: zod_1.z.number().int(),
            environments: zod_1.z.number().int(),
            warnings: zod_1.z.array(zod_1.z.string()),
        }),
        errorMessage: zod_1.z.string().optional(),
    }),
};
// ─────────────────────────────────────────────────────────
// Misc
// ─────────────────────────────────────────────────────────
// Self-update from GitHub Releases (electron/core/update/updater.ts). Status
// changes are also pushed as `{ kind: 'update:status', status }` events.
exports.UpdateStatusSchema = zod_1.z.object({
    state: zod_1.z.enum(['idle', 'checking', 'up-to-date', 'available', 'downloading', 'ready', 'error']),
    currentVersion: zod_1.z.string(),
    latestVersion: zod_1.z.string().optional(),
    releaseName: zod_1.z.string().optional(),
    releaseUrl: zod_1.z.string().optional(),
    releaseNotes: zod_1.z.string().optional(),
    progress: zod_1.z.number().optional(),
    error: zod_1.z.string().optional(),
    lastCheckedAt: zod_1.z.number().optional(),
    autoUpdate: zod_1.z.boolean(),
    canInstall: zod_1.z.boolean(),
});
exports.UpdateGetStatusContract = { input: zod_1.z.object({}), output: exports.UpdateStatusSchema };
exports.UpdateCheckContract = { input: zod_1.z.object({}), output: exports.UpdateStatusSchema };
exports.UpdateDownloadContract = { input: zod_1.z.object({}), output: exports.UpdateStatusSchema };
exports.UpdateInstallContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ ok: zod_1.z.boolean() }),
};
exports.UpdateSetAutoContract = {
    input: zod_1.z.object({ enabled: zod_1.z.boolean() }),
    output: exports.UpdateStatusSchema,
};
exports.AppInfoContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({
        version: zod_1.z.string(),
        platform: zod_1.z.enum(['macos', 'windows', 'linux']),
        dbPath: zod_1.z.string(),
    }),
};
exports.OpenExternalContract = {
    input: zod_1.z.object({ url: zod_1.z.string().url() }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
exports.ShowFilePickerContract = {
    input: zod_1.z.object({
        filters: zod_1.z.array(zod_1.z.object({ name: zod_1.z.string(), extensions: zod_1.z.array(zod_1.z.string()) })).optional(),
    }),
    output: zod_1.z.object({
        cancelled: zod_1.z.boolean(),
        filePath: zod_1.z.string().optional(),
    }),
};
exports.ReadFileTextContract = {
    input: zod_1.z.object({
        filePath: zod_1.z.string(),
        /** Read at most this many bytes (default 4 MiB). Used by import preview. */
        maxBytes: zod_1.z.number().int().positive().optional(),
    }),
    output: zod_1.z.object({
        content: zod_1.z.string(),
        truncated: zod_1.z.boolean(),
        error: zod_1.z.string().optional(),
    }),
};
// ─────────────────────────────────────────────────────────
// Teams (proxied to backend on the user's behalf)
// ─────────────────────────────────────────────────────────
exports.TeamListContract = {
    input: zod_1.z.object({}),
    // Backend returns nested Prisma rows; keep loose since output isn't validated.
    output: zod_1.z.array(zod_1.z.any()),
};
exports.TeamCreateContract = {
    input: zod_1.z.object({ name: zod_1.z.string().min(1).max(120) }),
    output: zod_1.z.any(),
};
exports.TeamInviteContract = {
    input: zod_1.z.object({ teamId: uuid, email: zod_1.z.string().email() }),
    output: zod_1.z.any(),
};
exports.TeamAcceptInviteContract = {
    input: zod_1.z.object({ code: zod_1.z.string().min(1) }),
    output: zod_1.z.any(),
};
// ─────────────────────────────────────────────────────────
// Billing & audit log (proxied to backend)
// ─────────────────────────────────────────────────────────
exports.TeamBillingContract = {
    input: zod_1.z.object({ teamId: uuid }),
    // The backend returns plan, status, currentPeriodEnd, cancelAtPeriodEnd,
    // and a `configured` flag indicating whether Stripe env vars are set.
    output: zod_1.z.any(),
};
exports.TeamBillingCheckoutContract = {
    input: zod_1.z.object({ teamId: uuid }),
    // Returns { url, sessionId }. The desktop handler opens `url` in the
    // default browser via shell.openExternal as a convenience.
    output: zod_1.z.any(),
};
exports.TeamBillingPortalContract = {
    input: zod_1.z.object({ teamId: uuid }),
    output: zod_1.z.any(),
};
exports.TeamAuditLogContract = {
    input: zod_1.z.object({ teamId: uuid, limit: zod_1.z.number().int().optional() }),
    output: zod_1.z.any(),
};
// ─────────────────────────────────────────────────────────
// Globals — per workspace (F3-01). The shared list syncs and is edited only
// in GlobalsModal (`globals:get` / `globals:save`). `globals:set` and
// `globals:delete` (scripts, chain extracts, VarEditor, "On this device
// only" rows) change this device's values only and never sync.
// ─────────────────────────────────────────────────────────
const GlobalsScope = zod_1.z.object({ workspaceId: zod_1.z.string().min(1) });
/** Effective globals of the workspace: shared (enabled) overlaid by this device's values. */
exports.GlobalsListContract = {
    input: GlobalsScope,
    output: zod_1.z.record(zod_1.z.string()),
};
/** GlobalsModal: shared list (with this device's `localValue`) + device-only keys. */
exports.GlobalsGetContract = {
    input: GlobalsScope,
    output: zod_1.z.object({
        variables: zod_1.z.array(index_1.Variable),
        localOnly: zod_1.z.array(zod_1.z.object({ key: zod_1.z.string(), value: zod_1.z.string() })),
    }),
};
/** Explicit edit of the shared list (secret values and `localValue` stay on this device). */
exports.GlobalsSaveContract = {
    input: GlobalsScope.extend({ variables: zod_1.z.array(index_1.Variable).max(index_1.GLOBALS_MAX_VARIABLES) }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
exports.GlobalsSetContract = {
    input: GlobalsScope.extend({ key: zod_1.z.string().min(1), value: zod_1.z.unknown() }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
exports.GlobalsDeleteContract = {
    input: GlobalsScope.extend({ key: zod_1.z.string().min(1) }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
// ─────────────────────────────────────────────────────────
// Chain boards (F3-02). Main owns the data (SQLite `chain_boards`, synced);
// the renderer keeps summaries plus at most 8 open boards. Boards are
// validated in main so a cap breach comes back as CHAIN_BOARD_TOO_LARGE.
// ─────────────────────────────────────────────────────────
exports.ChainListContract = {
    input: zod_1.z.object({ workspaceId: zod_1.z.string().min(1) }),
    output: zod_1.z.array(index_1.ChainSummarySchema),
};
exports.ChainGetContract = {
    input: zod_1.z.object({ id: zod_1.z.string().min(1) }),
    output: zod_1.z
        .object({
        id: zod_1.z.string(),
        workspaceId: zod_1.z.string(),
        name: zod_1.z.string(),
        board: zod_1.z.unknown(),
        viewport: index_1.ChainViewport.nullable(),
        createdAt: zod_1.z.number().int(),
        updatedAt: zod_1.z.number().int(),
    })
        .nullable(),
};
/**
 * `baseUpdatedAt` is the board's `updatedAt` when the renderer loaded it (or
 * last saved it). A pull that changed a clean row since then rejects the save
 * with CHAIN_STALE.
 */
exports.ChainSaveContract = {
    input: zod_1.z.object({
        id: zod_1.z.string().min(1),
        name: zod_1.z.string().optional(),
        board: zod_1.z.unknown().optional(),
        baseUpdatedAt: zod_1.z.number().int(),
    }),
    /** `localOnly`: the board is (still) kept on this device only after this save. */
    output: zod_1.z.object({ updatedAt: zod_1.z.number().int(), changed: zod_1.z.boolean(), localOnly: zod_1.z.boolean().optional() }),
};
exports.ChainCreateContract = {
    // `id`: a renderer placeholder board keeps its id when its first edit persists it.
    input: zod_1.z.object({ workspaceId: zod_1.z.string().min(1), name: zod_1.z.string(), board: zod_1.z.unknown().optional(),
        id: uuid.optional(),
        /** UI-NAV-01: group name; blank or null = ungrouped. */
        folder: zod_1.z.string().max(index_1.CHAIN_FOLDER_MAX).nullable().optional(),
    }),
    output: index_1.ChainSummarySchema.extend({ createdAt: zod_1.z.number().int() }),
};
/** UI-NAV-01: move a chain into a group (null = ungrouped). Dirty for sync; the board JSON is untouched. */
exports.ChainSetFolderContract = {
    input: zod_1.z.object({ id: zod_1.z.string().min(1), folder: zod_1.z.string().max(index_1.CHAIN_FOLDER_MAX).nullable() }),
    output: zod_1.z.object({ updatedAt: zod_1.z.number().int(), changed: zod_1.z.boolean(), localOnly: zod_1.z.boolean().optional() }),
};
exports.ChainDeleteContract = {
    input: zod_1.z.object({ id: zod_1.z.string().min(1) }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
/** Local pan/zoom: never dirty, never synced, `updatedAt` unchanged. */
exports.ChainSetViewportContract = {
    input: zod_1.z.object({ id: zod_1.z.string().min(1), viewport: index_1.ChainViewport }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
/** One-off hand-over of the pre-F3-02 localStorage boards (validated per chain in main). */
exports.ChainImportLegacyContract = {
    input: zod_1.z.object({ chains: zod_1.z.array(zod_1.z.unknown()).max(10_000) }),
    output: zod_1.z.object({
        imported: zod_1.z.number().int(),
        updated: zod_1.z.number().int(),
        skipped: zod_1.z.number().int(),
        /** Imported as a device-only copy (over the node/size caps or the 200-boards cap); not synced. */
        localOnly: zod_1.z.number().int(),
        /** Entries not imported (not boards) or boards imported with damaged parts left out: the panel says so. */
        incomplete: zod_1.z.number().int(),
        /** legacy chain id → board id, for every legacy chain known to main. */
        idMap: zod_1.z.record(zod_1.z.string()),
    }),
};
const OAuth2ConfigSchema = zod_1.z.object({
    grant: zod_1.z.enum(['client_credentials', 'password', 'authorization_code']),
    tokenUrl: zod_1.z.string(),
    authUrl: zod_1.z.string().optional(),
    redirectUri: zod_1.z.string().optional(),
    clientId: zod_1.z.string(),
    clientSecret: zod_1.z.string().optional(),
    scope: zod_1.z.string().optional(),
    username: zod_1.z.string().optional(),
    password: zod_1.z.string().optional(),
    tokenCacheKey: zod_1.z.string(),
});
exports.OAuthEnsureTokenContract = {
    input: OAuth2ConfigSchema,
    output: zod_1.z.object({
        ok: zod_1.z.boolean(),
        accessToken: zod_1.z.string().optional(),
        tokenType: zod_1.z.string().optional(),
        expiresAt: zod_1.z.number().optional(),
        error: zod_1.z.string().optional(),
    }),
};
exports.OAuthGetAuthUrlContract = {
    input: OAuth2ConfigSchema,
    output: zod_1.z.object({ url: zod_1.z.string(), verifier: zod_1.z.string() }),
};
exports.OAuthExchangeCodeContract = {
    input: OAuth2ConfigSchema.extend({
        code: zod_1.z.string(),
        verifier: zod_1.z.string(),
    }),
    output: zod_1.z.object({
        ok: zod_1.z.boolean(),
        accessToken: zod_1.z.string().optional(),
        error: zod_1.z.string().optional(),
    }),
};
// Auto headers attached to every outgoing request unless overridden by the
// user's request headers (case-insensitive). Stored globally per-device.
const AutoHeaderSchema = zod_1.z.object({
    key: zod_1.z.string().min(1).max(200),
    value: zod_1.z.string().max(2_000),
    enabled: zod_1.z.boolean(),
    builtin: zod_1.z.boolean().optional(),
    description: zod_1.z.string().optional(),
});
exports.AutoHeadersGetContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.array(AutoHeaderSchema),
};
exports.AutoHeadersSetContract = {
    input: zod_1.z.object({ items: zod_1.z.array(AutoHeaderSchema) }),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
// Network settings (Settings → Network): proxy and cookie jar. Per device,
// never synced. The proxy password is write-only: it goes to the keychain and
// only `hasPassword` comes back.
const ProxySettingsSchema = zod_1.z.object({
    mode: zod_1.z.enum(['off', 'system', 'custom']),
    url: zod_1.z.string().max(2_000),
    username: zod_1.z.string().max(500),
    bypass: zod_1.z.string().max(4_000),
});
const NetworkSettingsOutput = zod_1.z.object({
    proxy: ProxySettingsSchema.extend({ hasPassword: zod_1.z.boolean() }),
    cookiesEnabled: zod_1.z.boolean(),
});
exports.NetworkGetContract = {
    input: zod_1.z.object({}),
    output: NetworkSettingsOutput,
};
exports.NetworkSetContract = {
    input: zod_1.z.object({
        // password: a string replaces it, null removes it, absent keeps it.
        proxy: ProxySettingsSchema.extend({ password: zod_1.z.string().max(2_000).nullable().optional() }),
        cookiesEnabled: zod_1.z.boolean(),
    }),
    output: zod_1.z.discriminatedUnion('ok', [
        zod_1.z.object({ ok: zod_1.z.literal(true), settings: NetworkSettingsOutput }),
        zod_1.z.object({ ok: zod_1.z.literal(false), error: zod_1.z.string() }),
    ]),
};
const StoredCookieSchema = zod_1.z.object({
    name: zod_1.z.string(),
    value: zod_1.z.string(),
    domain: zod_1.z.string(),
    hostOnly: zod_1.z.boolean(),
    path: zod_1.z.string(),
    secure: zod_1.z.boolean(),
    httpOnly: zod_1.z.boolean(),
    expiresAt: zod_1.z.number().nullable(),
    createdAt: zod_1.z.number(),
});
exports.CookiesListContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.array(StoredCookieSchema),
};
exports.CookiesDeleteContract = {
    // Only `domain`: every cookie of that domain.
    input: zod_1.z.object({ domain: zod_1.z.string(), name: zod_1.z.string().optional(), path: zod_1.z.string().optional() }),
    output: zod_1.z.object({ removed: zod_1.z.number().int() }),
};
exports.CookiesClearContract = {
    input: zod_1.z.object({}),
    output: zod_1.z.object({ ok: zod_1.z.literal(true) }),
};
// ─────────────────────────────────────────────────────────
// Channel registry — single source of truth for the bridge.
// The preload script reads this to build the typed window.volt API.
// ─────────────────────────────────────────────────────────
exports.IPC = {
    'request:send': exports.RequestSendContract,
    'request:cancel': exports.RequestCancelContract,
    'response:saveBody': exports.ResponseSaveBodyContract,
    'response:getBody': exports.ResponseGetBodyContract,
    'response:release': exports.ResponseReleaseContract,
    'response:save': exports.ResponseSaveContract,
    'response:copy': exports.ResponseCopyContract,
    'ws:open': exports.WsOpenContract,
    'ws:send': exports.WsSendContract,
    'ws:close': exports.WsCloseContract,
    'grpc:loadProto': exports.GrpcLoadProtoContract,
    'grpc:invoke': exports.GrpcInvokeContract,
    'grpc:openStream': exports.GrpcOpenStreamContract,
    'grpc:streamSend': exports.GrpcStreamSendContract,
    'grpc:streamHalfClose': exports.GrpcStreamHalfCloseContract,
    'grpc:streamClose': exports.GrpcStreamCloseContract,
    'mcp:status': exports.McpStatusContract,
    'mcp:info': exports.McpInfoContract,
    'mcp:clearActivity': exports.McpClearActivityContract,
    'mcp:rotateToken': exports.McpRotateTokenContract,
    'mock:status': exports.MockStatusContract,
    'mock:start': exports.MockStartContract,
    'mock:stop': exports.MockStopContract,
    'mock:setWorkspace': exports.MockSetWorkspaceContract,
    'plugins:list': exports.PluginsListContract,
    'plugins:reload': exports.PluginsReloadContract,
    'plugins:openFolder': exports.PluginsOpenFolderContract,
    'plugins:applyTransformer': exports.PluginsApplyTransformerContract,
    'workspace:list': exports.WorkspaceListContract,
    'workspace:create': exports.WorkspaceCreateContract,
    'workspace:rename': exports.WorkspaceRenameContract,
    'workspace:delete': exports.WorkspaceDeleteContract,
    'collection:list': exports.CollectionListContract,
    'collection:create': exports.CollectionCreateContract,
    'collection:update': exports.CollectionUpdateContract,
    'collection:delete': exports.CollectionDeleteContract,
    'collection:duplicate': exports.CollectionDuplicateContract,
    'collection:export': exports.CollectionExportContract,
    'apiRequest:list': exports.RequestListContract,
    'apiRequest:get': exports.RequestGetContract,
    'apiRequest:create': exports.RequestCreateContract,
    'apiRequest:update': exports.RequestUpdateContract,
    'apiRequest:delete': exports.RequestDeleteContract,
    'env:list': exports.EnvListContract,
    'env:create': exports.EnvCreateContract,
    'env:update': exports.EnvUpdateContract,
    'env:delete': exports.EnvDeleteContract,
    'env:setActive': exports.EnvSetActiveContract,
    'env:getActive': exports.EnvGetActiveContract,
    'history:list': exports.HistoryListContract,
    'history:get': exports.HistoryGetContract,
    'history:clear': exports.HistoryClearContract,
    'auth:status': exports.AuthStatusContract,
    'auth:login': exports.AuthLoginContract,
    'auth:register': exports.AuthRegisterContract,
    'auth:logout': exports.AuthLogoutContract,
    'team:list': exports.TeamListContract,
    'team:create': exports.TeamCreateContract,
    'team:invite': exports.TeamInviteContract,
    'team:acceptInvite': exports.TeamAcceptInviteContract,
    'team:billing': exports.TeamBillingContract,
    'team:billingCheckout': exports.TeamBillingCheckoutContract,
    'team:billingPortal': exports.TeamBillingPortalContract,
    'team:auditLog': exports.TeamAuditLogContract,
    'widget:favorites': exports.WidgetFavoritesContract,
    'widget:setFavorite': exports.WidgetSetFavoriteContract,
    'widget:ready': exports.WidgetReadyContract,
    'widget:runResult': exports.WidgetRunResultContract,
    'mcp:chainResult': exports.McpChainResultContract,
    'globals:list': exports.GlobalsListContract,
    'globals:get': exports.GlobalsGetContract,
    'globals:save': exports.GlobalsSaveContract,
    'globals:set': exports.GlobalsSetContract,
    'globals:delete': exports.GlobalsDeleteContract,
    'chain:list': exports.ChainListContract,
    'chain:get': exports.ChainGetContract,
    'chain:save': exports.ChainSaveContract,
    'chain:create': exports.ChainCreateContract,
    'chain:setFolder': exports.ChainSetFolderContract,
    'chain:delete': exports.ChainDeleteContract,
    'chain:setViewport': exports.ChainSetViewportContract,
    'chain:importLegacy': exports.ChainImportLegacyContract,
    'oauth:ensureToken': exports.OAuthEnsureTokenContract,
    'oauth:getAuthUrl': exports.OAuthGetAuthUrlContract,
    'oauth:exchangeCode': exports.OAuthExchangeCodeContract,
    'autoHeaders:get': exports.AutoHeadersGetContract,
    'autoHeaders:set': exports.AutoHeadersSetContract,
    'network:get': exports.NetworkGetContract,
    'network:set': exports.NetworkSetContract,
    'cookies:list': exports.CookiesListContract,
    'cookies:delete': exports.CookiesDeleteContract,
    'cookies:clear': exports.CookiesClearContract,
    'sync:status': exports.SyncStatusContract,
    'sync:force': exports.SyncForceContract,
    'conflict:list': exports.ConflictListContract,
    'conflict:dismiss': exports.ConflictDismissContract,
    'conflict:restore': exports.ConflictRestoreContract,
    'import:source': exports.ImportSourceContract,
    'app:info': exports.AppInfoContract,
    'update:status': exports.UpdateGetStatusContract,
    'update:check': exports.UpdateCheckContract,
    'update:download': exports.UpdateDownloadContract,
    'update:install': exports.UpdateInstallContract,
    'update:setAuto': exports.UpdateSetAutoContract,
    'app:openExternal': exports.OpenExternalContract,
    'app:showFilePicker': exports.ShowFilePickerContract,
    'app:readFileText': exports.ReadFileTextContract,
};
// ─────────────────────────────────────────────────────────
// Push-from-main events (one-way: main → renderer)
// Examples: "your sync state changed", "a conflict was detected"
// ─────────────────────────────────────────────────────────
exports.SyncStateChangedEvent = zod_1.z.object({
    type: zod_1.z.literal('sync:stateChanged'),
    state: zod_1.z.enum(['offline', 'syncing', 'synced', 'conflict', 'error']),
    pendingChanges: zod_1.z.number().int(),
});
exports.ConflictDetectedEvent = zod_1.z.object({
    type: zod_1.z.literal('sync:conflictDetected'),
    workspaceId: zod_1.z.string().uuid(),
    rowId: zod_1.z.string().uuid(),
    table: zod_1.z.enum(['collection', 'request', 'environment']),
    overwrittenByName: zod_1.z.string(),
});
exports.DataChangedEvent = zod_1.z.object({
    // Fired whenever local DB changes (push, pull, or local edit).
    // Renderer invalidates relevant TanStack Query keys.
    type: zod_1.z.literal('data:changed'),
    table: zod_1.z.enum(['collection', 'request', 'environment', 'workspace']),
    workspaceId: zod_1.z.string().uuid().optional(),
});
exports.MainEvent = zod_1.z.discriminatedUnion('type', [
    exports.SyncStateChangedEvent,
    exports.ConflictDetectedEvent,
    exports.DataChangedEvent,
]);
//# sourceMappingURL=contracts.js.map