// IPC handlers — central dispatch.
//
// Every channel from packages/shared/src/ipc/contracts.ts is mapped here.
// Each handler:
//   1. Validates input with the Zod schema (preload also validates but defense-in-depth)
//   2. Calls into core/* services
//   3. Returns output (also validated against output schema)
//
// All handlers are async and return promises; renderer awaits via window.volt.

import { app, ipcMain, shell, dialog, BrowserWindow, clipboard } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import {
  IPC,
  type IpcChannel,
  type ResolvedRequest,
  type ResponseBodyPayload,
} from '@volt/shared';

import {
  createCollection,
  createEnvironment,
  createRequest,
  createWorkspace,
  deleteGlobal,
  deleteWorkspaceLocal,
  duplicateCollection,
  getActiveEnvironment,
  getAutoHeaders,
  getEnvironment,
  getGlobalsView,
  getHistoryBody,
  getHistoryEntry,
  getRequest,
  getWorkspace,
  listCollections,
  listEnvironments,
  listGlobals,
  listHistory,
  listRequests,
  listWorkspaces,
  recordHistory,
  renameWorkspace,
  saveGlobals,
  listChains,
  getChain,
  saveChain,
  setChainFolder,
  createChain,
  deleteChain,
  setChainViewportLocal,
  importLegacyChainBoards,
  restoreChain,
  setActiveEnvironment,
  setAutoHeaders,
  setGlobal,
  softDeleteCollection,
  softDeleteEnvironment,
  softDeleteRequest,
  updateCollection,
  updateEnvironment,
  applyScriptEnvChanges,
  updateRequest,
  clearHistory,
  listActiveConflicts,
  dismissConflict,
  getConflictById,
  isNeverSyncedWorkspace,
  promoteWorkspaceToCloud,
} from '../core/db/queries';
import { AuthExtInput, runAuthExt } from '../core/auth-ext';
import { deepLinks, publicFetch } from '../core/deeplink-main';
import { TeamAdminInput, buildTeamAdminRequest } from '../core/team-admin';
import { getDbPath } from '../core/db/connection';
import { ACCOUNT_PATHS, openAccountWeb, voltIpcError, webOrigin } from '../core/plan-web';
import { authedFetch, currentUser, expireSession, login as authLogin, loginWithGoogle, logout as authLogout, register as authRegister } from '../core/auth/manager';
import { cancelGoogleSignIn } from '../core/auth/google-signin';
import { executeRequest, cancelRequest, isTempResponsePath } from '../core/http/engine';
import { bodyCache } from '../core/http/body-cache';
import { getNetworkSettings, hasProxyPassword, setNetworkSettings, storedJar } from '../core/http/network';
import { bodyText, resolveBody, toPayload } from '../core/http/body-view';
import {
  applyScriptRequestView,
  emptyTiming,
  toScriptRequestView,
  toScriptResponseView,
} from '../core/scripts/views';
import {
  completeWidgetRun,
  getWidgetFavorites,
  isWidgetSupported,
  markRendererReady,
  recordWidgetResult,
  scheduleSnapshot,
  setWidgetFavorite,
} from '../core/widget/bridge';
import { completeChainCall } from '../core/mcp/chain-bridge';
import { wsClose, wsOpen, wsSend } from '../core/http/ws';
import {
  invokeUnary,
  loadProto,
  openStream as grpcOpenStream,
  streamClose as grpcStreamClose,
  streamHalfClose as grpcStreamHalfClose,
  streamSend as grpcStreamSend,
} from '../core/grpc/engine';
import { getMockStatus, setMockWorkspace, startMockServer, stopMockServer } from '../core/mock/server';
import {
  applyTransformer,
  ensurePluginsFolder,
  listPlugins,
  loadAllPlugins,
  pluginsDir,
} from '../core/plugins/runtime';
import {
  buildAuthCodeUrl,
  ensureToken,
  exchangeAuthCode,
} from '../core/auth/oauth';
import {
  runPostResponse,
  runPreRequest,
  type ScriptTestResult,
} from '../core/scripts/runner';
import { forceSync, getSyncStatus, notifyDirty, startSync, stopSync, refreshRemoteWorkspaces } from '../core/sync/engine';
import { discardWorkspaceChanges, restoreFromHistory } from '../core/sync/engine';
import { createHistoryClient } from '../core/history';
import { registerCollabHandlers } from '../core/collab/ipc';
import { registerShareHandlers } from '../core/share/ipc';
import { registerForkHandlers } from '../core/fork/ipc';
import { isReadOnlyError, readOnlyErrorFrom } from '../core/db/readonly';
import { globalValueText } from '../core/db/globals';
import { runImport } from '../core/import/run';
import { deliverSendOutput } from '../core/mcp/capture';
import { getMcpStatus, getMcpTools, rotateMcpServerToken } from '../core/mcp/server';
import { clearActivity as clearMcpActivity, getActivity as getMcpActivity } from '../core/mcp/activity';
import { exportPostman } from '../core/export/postman';
import { exportInsomnia } from '../core/export/insomnia';
import { exportOpenAPI } from '../core/export/openapi';
import { exportDocs } from '../core/export/docs';
import { exportDocsHtml } from '../core/export/docs-html';
import {
  checkForUpdates,
  downloadUpdate,
  getUpdateStatus,
  installAndRestart,
  setAutoUpdate,
} from '../core/update/updater';

const WIDGET_SNAPSHOT_CHANNELS =
  /^(apiRequest:(update|delete)|collection:(update|delete)|workspace:(rename|delete)|env:(setActive|update|delete))$/;

export function registerIpcHandlers() {
  // Generic handler wrapper: validates input via contract, catches errors.
  for (const channel of Object.keys(IPC) as IpcChannel[]) {
    ipcMain.handle(channel, async (event, rawInput) => {
      const contract = IPC[channel];
      // Log the channel only: inputs carry passwords, tokens, client
      // secrets and request bodies, which must never reach the console/logs.
      console.log(`[ipc] <- ${channel}`);
      try {
        // Renderer may invoke no-arg channels as `volt['auth:status']()`,
        // which arrives here as `undefined`. Treat that as `{}` so empty-object
        // schemas don't reject it.
        const parsed = contract.input.parse(rawInput ?? {});
        // The widget bridge needs to know which renderer to send runs to.
        if (channel === 'widget:ready') markRendererReady(event.sender);
        const result = await dispatch(channel, parsed as never);
        // Names, methods, collections or the active env may have changed —
        // refresh the desktop widget (debounced, no-op when unchanged).
        if (WIDGET_SNAPSHOT_CHANNELS.test(channel)) scheduleSnapshot();
        return result;
      } catch (err) {
        if (err instanceof z.ZodError) {
          console.error(`[ipc] zod failed for ${channel}:`, err.errors);
          throw new Error(`Invalid input for ${channel}: ${err.errors[0]?.message ?? 'validation failed'}`);
        }
        // F1-02: a write the read-only trigger rejected is an expected
        // outcome for viewers; the renderer shows the hint strip, no toast.
        if (isReadOnlyError(err)) {
          console.log(`[ipc] ${channel} rejected: workspace is read-only`);
          throw readOnlyErrorFrom(err);
        }
        console.error(`[ipc] handler threw for ${channel}:`, err);
        throw err;
      }
    });
  }
  registerReadOnlyHandlers();
  registerPlanHandlers();
  registerHistoryHandlers();
  registerCollabHandlers();
  registerShareHandlers();
  registerForkHandlers();
}

// F4-02/F4-03: desktop-only channel (not in the shared contract) for the
// change history panel. Pages and entry diffs go through authedFetch and are
// never stored; `abort` cancels a request when the panel closes.
const historyClient = createHistoryClient({ authedFetch, signedIn: () => !!currentUser() });
const uuidStr = z.string().uuid();
const HistoryInput = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('list'),
    key: z.string().max(64),
    workspaceId: uuidStr,
    table: z.enum(['request', 'collection']),
    rowId: uuidStr,
    cursor: z.string().regex(/^\d{1,19}$/).nullish(),
  }),
  z.object({
    op: z.literal('entry'),
    key: z.string().max(64),
    workspaceId: uuidStr,
    table: z.enum(['request', 'collection']),
    rowId: uuidStr,
    revision: z.string().regex(/^\d{1,19}$/),
    full: z.boolean().optional(),
  }),
  z.object({ op: z.literal('abort'), key: z.string().max(64) }),
  z.object({
    op: z.literal('restore'),
    workspaceId: uuidStr,
    table: z.enum(['request', 'collection']),
    rowId: uuidStr,
    asOf: z.string().regex(/^\d{1,19}$/),
  }),
]);

/** Sign-out: nothing of the panel keeps running. */
export function abortHistoryRequests() {
  historyClient.abortAll();
}

function registerHistoryHandlers() {
  ipcMain.handle('changeHistory:call', async (_event, rawInput) => {
    const input = HistoryInput.parse(rawInput ?? {});
    console.log(`[ipc] <- changeHistory:call ${input.op}`);
    if (input.op === 'restore') {
      const { op: _op, ...rest } = input;
      return restoreFromHistory(rest);
    }
    return historyClient.call(input);
  });
}

// F8-07: desktop-only channel (not in the shared contract): open the web
// account area signed in, via the one-time handoff link.
function registerPlanHandlers() {
  ipcMain.handle('plan:openAccount', async (_event, rawInput) => {
    const { to } = z.object({ to: z.enum(ACCOUNT_PATHS) }).parse(rawInput ?? {});
    console.log('[ipc] <- plan:openAccount');
    if (!currentUser()) throw new Error('Sign in to open your account.');
    return openAccountWeb(to, {
      authedFetch,
      openExternal: (url) => shell.openExternal(url),
      webOrigin: webOrigin(app.isPackaged),
    });
  });
}

// F1-02: desktop-only channel (not in the shared IPC contract): drop a viewer
// workspace's unpushed changes and re-pull it. Exposed by the preload as
// window.volt.discardLocalChanges.
function registerReadOnlyHandlers() {
  ipcMain.handle('sync:discardLocal', async (_event, rawInput) => {
    const { workspaceId } = z.object({ workspaceId: z.string().uuid() }).parse(rawInput ?? {});
    console.log('[ipc] <- sync:discardLocal');
    return discardWorkspaceChanges(workspaceId);
  });

  // F2-04/05: forgot/reset password, verification, deep-link invite. Results
  // are plain objects; the reset token and invite code stay in main.
  ipcMain.handle('auth:ext', async (_event, rawInput) => {
    const input = AuthExtInput.parse(rawInput ?? {});
    console.log(`[ipc] <- auth:ext ${input.op}`);
    return runAuthExt(input, {
      router: deepLinks,
      publicFetch,
      authedFetch,
      currentUser,
      expireSession,
      refreshWorkspaces: () => refreshRemoteWorkspaces(),
    });
  });

  // F2-01..03: member admin, ownership, team delete, move workspace. One
  // request per call; the workspace list is re-read once when ownership or
  // membership changed (stops sync for workspaces that disappeared).
  ipcMain.handle('team:admin', async (_event, rawInput) => {
    const input = TeamAdminInput.parse(rawInput ?? {});
    console.log(`[ipc] <- team:admin ${input.op}`);
    const user = currentUser();
    if (!user) throw new Error('Sign in to manage teams.');
    const req = buildTeamAdminRequest(input, user.id);
    const result = await teamApi(req.method, req.path, req.body).catch((e: Error & { code?: string }) => {
      throw voltIpcError(e);
    });
    if (req.refreshWorkspaces) {
      await refreshRemoteWorkspaces().catch((e) =>
        console.warn('[sync] refresh after team admin failed:', (e as Error).message),
      );
    }
    return result;
  });
}

// ─────────────────────────────────────────────────────────
// Dispatch — one case per channel
// ─────────────────────────────────────────────────────────

async function dispatch<C extends IpcChannel>(channel: C, input: unknown): Promise<unknown> {
  switch (channel) {
    // ──── Request execution
    case 'request:send': {
      const {
        inFlightId,
        request,
        preRequestScript,
        postResponseScript,
        variables,
        environmentId,
        requestName,
        requestId,
        iteration,
      } = input as {
        inFlightId: string;
        request: ResolvedRequest;
        preRequestScript?: string;
        postResponseScript?: string;
        variables?: Record<string, string>;
        workspaceId?: string;
        environmentId?: string | null;
        requestName?: string;
        requestId?: string | null;
        iteration?: { index: number; count: number; data?: Record<string, unknown> };
      };
      // F3-01: scripts read and write this workspace's globals.
      const scriptOptions = {
        requestName,
        requestId,
        workspaceId: (input as { workspaceId?: string }).workspaceId ?? guessActiveWorkspace(),
        // Set by the collection runner: pm.info.iteration / pm.iterationData.
        iteration: iteration?.index,
        iterationCount: iteration?.count,
        iterationData: iteration?.data,
      };

      const varMap = new Map<string, string>(Object.entries(variables ?? {}));
      let preScriptOutput: ScriptOutputView | undefined;
      let postScriptOutput: ScriptOutputView | undefined;

      // Build env context for script `volt.environment.*` access. Read on every
      // script run so the latest value (e.g. one a previous post-script wrote)
      // is visible.
      function loadEnvCtx() {
        if (!environmentId) return null;
        const env = getEnvironment(environmentId);
        if (!env) return null;
        return {
          name: env.name,
          // Full rows: the runner skips `enabled: false` vars in pm.environment.get.
          // Scripts see this device's value (F1-04: local ?? shared).
          variables: (env.variables as Array<{ key: string; value: string; localValue?: string | null }>).map(
            ({ localValue, ...v }) => ({ ...v, value: localValue ?? v.value }),
          ),
        };
      }

      // Pre-request script: lets the user mutate the (already-resolved)
      // request before dispatch and set globals for subsequent runs.
      if (preRequestScript && preRequestScript.trim()) {
        const view = toScriptRequestView(request);
        const envCtx = loadEnvCtx();
        const result = await runPreRequest(preRequestScript, view, varMap, envCtx, scriptOptions);
        preScriptOutput = { logs: result.logs, error: result.error, tests: result.tests };
        if (result.envMutations && environmentId) {
          // F1-04: values go to the local table (no sync churn, works for
          // viewers); the synced row changes only for new/removed keys.
          if (applyScriptEnvChanges(environmentId, result.envMutations.changes)) notifyDirty();
        }
        if (!result.ok) {
          recordWidgetResult(requestId, { ok: false, errorMessage: `Pre-request script failed` });
          const failed = {
            ok: false as const,
            errorCode: 'PRE_SCRIPT_ERROR',
            errorMessage: `Pre-request script failed: ${result.error}`,
            timing: emptyTiming(),
            preScript: preScriptOutput,
          };
          deliverSendOutput(requestId, failed);
          return failed;
        }
        applyScriptRequestView(request, result.request);
      }

      const output = await executeRequest(inFlightId, request);

      // F0.5 P-02/P-03: main owns the body. Cache the Buffer under a
      // responseId (= history row id) and decode the display payload once;
      // the post-script reuses that text.
      const responseId = randomUUID();
      let display: ResponseBodyPayload | null = null;
      if (output.ok) {
        bodyCache.set(responseId, {
          body: output.body,
          tempFile: output.bodyTempFile,
          contentType: output.bodyContentType,
          size: output.bodySizeBytes,
        });
        if (output.body) display = toPayload(output.body, output.bodyContentType);
        else if (output.bodyTempFile) display = { kind: 'tempfile', size: output.bodySizeBytes };
      }

      // Post-response script
      if (postResponseScript && postResponseScript.trim()) {
        const view = toScriptRequestView(request);
        const responseView = toScriptResponseView(output, display);
        const envCtx = loadEnvCtx();
        const result = await runPostResponse(
          postResponseScript,
          view,
          responseView,
          varMap,
          envCtx,
          scriptOptions,
        );
        postScriptOutput = { logs: result.logs, error: result.error, tests: result.tests };
        if (result.envMutations && environmentId) {
          // F1-04: values go to the local table (no sync churn, works for
          // viewers); the synced row changes only for new/removed keys.
          if (applyScriptEnvChanges(environmentId, result.envMutations.changes)) notifyDirty();
        }
      }

      // Record in history (best-effort; failure doesn't fail the request)
      try {
        // Prefer the workspace the renderer sent; guessActiveWorkspace() is
        // only a fallback for old callers (it picks the first workspace in
        // the DB, which is wrong as soon as there's more than one).
        const sent = input as { workspaceId?: string; requestId?: string | null };
        const workspaceId = sent.workspaceId ?? guessActiveWorkspace();
        if (workspaceId) {
          recordHistory({
            id: responseId,
            workspaceId,
            requestId: sent.requestId ?? null,
            method: request.method,
            url: request.url,
            requestSnapshot: request,
            statusCode: output.ok ? output.statusCode : null,
            responseHeaders: output.ok ? output.headers : null,
            // The Buffer itself: no copy; recordHistory drops it when over the cap.
            responseBody: output.ok ? output.body : null,
            responseSizeBytes: output.ok ? output.bodySizeBytes : null,
            responseContentType: output.ok ? output.bodyContentType : null,
            startedAt: Date.now() - (output.timing?.totalMs ?? 0),
            durationMs: output.timing?.totalMs ?? 0,
            errorCode: output.ok ? null : output.errorCode,
          });
        }
      } catch (e) {
        console.error('history record failed:', e);
      }

      recordWidgetResult(requestId, output);
      // sentRequest: the resolved request, shown by the chain inspector.
      const scripts = {
        preScript: preScriptOutput,
        postScript: postScriptOutput,
        sentRequest: request,
      };
      if (!output.ok) {
        const failed = { ...output, ...scripts };
        deliverSendOutput(requestId, failed);
        return failed;
      }
      // The renderer gets metadata + the display payload, never the Buffer.
      const { body, ...meta } = output;
      // MCP reads the raw bytes in main.
      deliverSendOutput(requestId, { ...meta, body, ...scripts });
      return { ...meta, responseId, body: display, ...scripts };
    }
    case 'ws:open': {
      // headers/protocols are forwarded when the contract carries them.
      const { url, headers, protocols } = input as {
        url: string;
        headers?: Record<string, string>;
        protocols?: string[];
      };
      return wsOpen(url, { headers, protocols });
    }
    case 'ws:send': {
      const { connectionId, text } = input as { connectionId: string; text: string };
      return wsSend(connectionId, text);
    }
    case 'ws:close': {
      const { connectionId, code, reason } = input as { connectionId: string; code?: number; reason?: string };
      return wsClose(connectionId, code, reason);
    }
    case 'grpc:loadProto': {
      const { protoPath } = input as { protoPath: string };
      return loadProto(protoPath);
    }
    case 'grpc:invoke': {
      return invokeUnary(
        input as {
          address: string;
          protoPath: string;
          service: string;
          method: string;
          message: string;
          metadata?: Record<string, string>;
          timeoutMs?: number;
        },
      );
    }
    case 'grpc:openStream': {
      return grpcOpenStream(
        input as {
          address: string;
          protoPath: string;
          service: string;
          method: string;
          message?: string;
          metadata?: Record<string, string>;
        },
      );
    }
    case 'grpc:streamSend': {
      const { connectionId, message } = input as { connectionId: string; message: string };
      return grpcStreamSend(connectionId, message);
    }
    case 'grpc:streamHalfClose': {
      const { connectionId } = input as { connectionId: string };
      return grpcStreamHalfClose(connectionId);
    }
    case 'grpc:streamClose': {
      const { connectionId } = input as { connectionId: string };
      return grpcStreamClose(connectionId);
    }
    case 'mcp:status':
      return getMcpStatus();
    case 'mcp:info':
      return { status: getMcpStatus(), tools: getMcpTools(), ...getMcpActivity() };
    case 'mcp:clearActivity':
      clearMcpActivity();
      return { ok: true as const };
    case 'mcp:rotateToken':
      return rotateMcpServerToken();
    case 'mock:status': {
      return getMockStatus();
    }
    case 'mock:start': {
      const { port } = input as { port?: number };
      return startMockServer(port);
    }
    case 'mock:stop': {
      return stopMockServer();
    }
    case 'mock:setWorkspace': {
      const { workspaceId } = input as { workspaceId: string | null };
      return setMockWorkspace(workspaceId);
    }
    case 'plugins:list': {
      return { plugins: listPlugins(), dir: pluginsDir() };
    }
    case 'plugins:reload': {
      const result = loadAllPlugins();
      return { ...result, plugins: listPlugins() };
    }
    case 'plugins:openFolder': {
      const dir = ensurePluginsFolder();
      void shell.openPath(dir);
      return { ok: true, dir };
    }
    case 'plugins:applyTransformer': {
      return applyTransformer(
        input as {
          transformerId: string;
          body: string;
          contentType: string | null;
          headers?: Record<string, string>;
        },
      );
    }
    case 'request:cancel': {
      const { inFlightId } = input as { inFlightId: string };
      return { cancelled: cancelRequest(inFlightId) };
    }
    case 'response:saveBody': {
      const { defaultName, contentBase64, tempPath } = input as {
        defaultName: string;
        contentBase64?: string | null;
        tempPath?: string | null;
      };
      try {
        // Only copy files the HTTP engine spilled itself, never an arbitrary
        // path supplied by the renderer. Checked before showing the dialog.
        if (!contentBase64 && tempPath && !isTempResponsePath(tempPath)) {
          return { success: false, errorMessage: 'Response body file is not available.' };
        }
        const window = BrowserWindow.getFocusedWindow();
        const save = await dialog.showSaveDialog(window ?? undefined!, {
          title: 'Save response',
          defaultPath: defaultName,
        });
        if (save.canceled || !save.filePath) {
          return { success: false, cancelled: true };
        }
        if (contentBase64) {
          fs.writeFileSync(save.filePath, Buffer.from(contentBase64, 'base64'));
        } else if (tempPath) {
          fs.copyFileSync(tempPath, save.filePath);
        } else {
          return { success: false, errorMessage: 'No response body to save.' };
        }
        return { success: true, path: save.filePath };
      } catch (e) {
        return { success: false, errorMessage: (e as Error).message };
      }
    }

    case 'response:getBody': {
      const { responseId, format } = input as { responseId: string; format?: boolean };
      return resolveBody(responseId, { format }, { cache: bodyCache, loadHistory: getHistoryBody });
    }
    case 'response:release': {
      const { responseId, all } = input as { responseId?: string; all?: boolean };
      if (all) bodyCache.clear();
      else if (responseId) bodyCache.delete(responseId);
      return { ok: true as const };
    }
    case 'response:save': {
      const { responseId, defaultName } = input as { responseId: string; defaultName: string };
      try {
        const src = responseBytes(responseId);
        if (!src) return { success: false, errorMessage: 'No response body to save.' };
        const window = BrowserWindow.getFocusedWindow();
        const save = await dialog.showSaveDialog(window ?? undefined!, {
          title: 'Save response',
          defaultPath: defaultName,
        });
        if (save.canceled || !save.filePath) {
          return { success: false, cancelled: true };
        }
        if (src.body) fs.writeFileSync(save.filePath, src.body);
        else fs.copyFileSync(src.tempFile!, save.filePath);
        return { success: true, path: save.filePath };
      } catch (e) {
        return { success: false, errorMessage: (e as Error).message };
      }
    }
    case 'response:copy': {
      const { responseId } = input as { responseId: string };
      const src = responseBytes(responseId);
      if (!src?.body) return { ok: false, errorMessage: 'Response body is not available.' };
      clipboard.writeText(bodyText(src.body, src.contentType));
      return { ok: true };
    }

    // ──── Workspaces
    case 'workspace:list': {
      const all = listWorkspaces();
      return {
        personal: all.filter((w) => w.ownerTeamId == null),
        team: all.filter((w) => w.ownerTeamId != null),
      };
    }
    case 'workspace:create': {
      const { name, teamId } = input as { name: string; teamId?: string };
      const user = currentUser();
      if (!user) {
        // Offline / not signed in → local-only workspace.
        return createWorkspace({ name, localOnly: true, ownerUserId: null, ownerTeamId: null });
      }
      // Signed in → register on backend first (using a shared id), then mirror
      // locally as a cloud workspace. If the backend call fails, propagate the
      // error so the renderer can show it rather than silently creating a
      // workspace that can never sync.
      const id = crypto.randomUUID();
      // F8-07: a plan refusal reaches the renderer with its code and details.
      const created = (await teamApi('POST', '/api/workspaces', { id, name, teamId }).catch((e) => {
        throw voltIpcError(e);
      })) as {
        id: string;
      };
      const ws = createWorkspace({
        id: created.id,
        name,
        localOnly: false,
        ownerUserId: user.id,
        ownerTeamId: teamId ?? null,
      });
      // Open its live stream and record it as known for this account.
      void refreshRemoteWorkspaces().catch(() => undefined);
      return ws;
    }
    case 'workspace:sync': {
      // "Sync this workspace": a workspace made while signed out joins the
      // account. Server first, under the same id (so rows keep their ids),
      // then the local flip; the regular push uploads its contents.
      const { id } = input as { id: string };
      const user = currentUser();
      if (!user) throw new Error('Sign in to sync this workspace.');
      const ws = getWorkspace(id);
      if (!ws) throw new Error('Workspace not found.');
      if (!ws.localOnly) return ws;
      if (!isNeverSyncedWorkspace(id)) {
        throw new Error(
          'This workspace is a copy of one that was synced before, so it cannot be synced as is. Export its collections and import them into a synced workspace.',
        );
      }
      // A run cut short after the server call left it registered: don't create it twice.
      const remote = (await teamApi('GET', '/api/workspaces')) as { personal?: Array<{ id: string }> };
      if (!(remote.personal ?? []).some((w) => w.id === id)) {
        // F8-07: a plan refusal reaches the renderer with its code and details.
        await teamApi('POST', '/api/workspaces', { id, name: ws.name }).catch((e) => {
          throw voltIpcError(e);
        });
      }
      const synced = promoteWorkspaceToCloud(id, user.id);
      // Records it as known for this account and opens its live stream; the
      // push (version check and first pull included) follows within a second.
      void refreshRemoteWorkspaces().catch(() => undefined);
      notifyDirty();
      return synced;
    }
    case 'workspace:rename': {
      const { id, name } = input as { id: string; name: string };
      const ws = getWorkspace(id);
      // Cloud workspace: rename on the server first so teammates get it; a
      // failure surfaces to the renderer instead of diverging silently.
      if (ws && !ws.localOnly && currentUser()) {
        await teamApi('PATCH', `/api/workspaces/${id}`, { name });
      }
      return renameWorkspace(id, name);
    }
    case 'workspace:delete': {
      const { id } = input as { id: string };
      const ws = getWorkspace(id);
      if (ws && !ws.localOnly && currentUser()) {
        // Server-side soft delete (30-day recovery); teammates drop it on
        // their next workspace refresh.
        await teamApi('DELETE', `/api/workspaces/${id}`);
      }
      deleteWorkspaceLocal(id);
      return { deleted: true };
    }

    // ──── Collections
    case 'collection:list': {
      const { workspaceId } = input as { workspaceId: string };
      return listCollections(workspaceId);
    }
    case 'collection:create': {
      const result = createCollection(input as Parameters<typeof createCollection>[0]);
      notifyDirty();
      return result;
    }
    case 'collection:duplicate': {
      const { id } = input as { id: string };
      const result = duplicateCollection(id);
      if (!result) throw new Error('Collection not found');
      notifyDirty();
      return result;
    }
    case 'collection:update': {
      const { id, ...patch } = input as { id: string } & Parameters<typeof updateCollection>[1];
      const result = updateCollection(id, patch);
      notifyDirty();
      return result;
    }
    case 'collection:delete': {
      const { id } = input as { id: string };
      softDeleteCollection(id);
      notifyDirty();
      return { deleted: true };
    }
    case 'collection:export': {
      const { workspaceId, collectionId, format } = input as {
        workspaceId: string;
        collectionId?: string;
        format: 'postman' | 'insomnia' | 'openapi' | 'markdown' | 'html';
      };
      try {
        const { content, filename } =
          format === 'postman'
            ? exportPostman(workspaceId, collectionId ?? null)
            : format === 'insomnia'
              ? exportInsomnia(workspaceId, collectionId ?? null)
              : format === 'openapi'
                ? exportOpenAPI(workspaceId, collectionId ?? null)
                : format === 'html'
                  ? exportDocsHtml(workspaceId, collectionId ?? null)
                  : exportDocs(workspaceId, collectionId ?? null);
        const window = BrowserWindow.getFocusedWindow();
        const isMd = format === 'markdown';
        const save = await dialog.showSaveDialog(window ?? undefined!, {
          title: `Export as ${format}`,
          defaultPath: filename,
          filters: isMd
            ? [{ name: 'Markdown', extensions: ['md'] }]
            : format === 'html'
              ? [{ name: 'HTML', extensions: ['html'] }]
              : [{ name: 'JSON', extensions: ['json'] }],
        });
        if (save.canceled || !save.filePath) {
          return { success: false, cancelled: true };
        }
        fs.writeFileSync(save.filePath, content, 'utf-8');
        return { success: true, path: save.filePath };
      } catch (e) {
        return { success: false, errorMessage: (e as Error).message };
      }
    }

    // ──── Requests
    case 'apiRequest:list': {
      const { workspaceId, collectionId } = input as {
        workspaceId: string;
        collectionId?: string | null;
      };
      return listRequests(workspaceId, collectionId);
    }
    case 'apiRequest:get':
      return getRequest((input as { id: string }).id);
    case 'apiRequest:create': {
      const result = createRequest(input as Parameters<typeof createRequest>[0]);
      notifyDirty();
      return result;
    }
    case 'apiRequest:update': {
      const { id, ...patch } = input as { id: string } & Parameters<typeof updateRequest>[1];
      const result = updateRequest(id, patch);
      notifyDirty();
      return result;
    }
    case 'apiRequest:delete': {
      const { id } = input as { id: string };
      softDeleteRequest(id);
      notifyDirty();
      return { deleted: true };
    }

    // ──── Environments
    case 'env:list':
      return listEnvironments((input as { workspaceId: string }).workspaceId);
    case 'env:create': {
      const created = createEnvironment(input as Parameters<typeof createEnvironment>[0]);
      notifyDirty();
      return created;
    }
    case 'env:update': {
      const { id, ...patch } = input as { id: string } & Parameters<typeof updateEnvironment>[1];
      const result = updateEnvironment(id, patch);
      notifyDirty();
      return result;
    }
    case 'env:delete': {
      const { id } = input as { id: string };
      // Don't leave a dangling active-environment pointer behind.
      const doomed = getEnvironment(id);
      if (doomed && getActiveEnvironment(doomed.workspaceId) === id) {
        setActiveEnvironment(doomed.workspaceId, null);
      }
      softDeleteEnvironment(id);
      notifyDirty();
      return { deleted: true };
    }
    case 'env:setActive': {
      const { workspaceId, environmentId } = input as {
        workspaceId: string;
        environmentId: string | null;
      };
      setActiveEnvironment(workspaceId, environmentId);
      return { ok: true as const };
    }
    case 'env:getActive': {
      const { workspaceId } = input as { workspaceId: string };
      return { environmentId: getActiveEnvironment(workspaceId) };
    }

    // ──── History
    case 'history:list': {
      const args = input as { workspaceId: string; limit: number; cursor?: string; search?: string };
      const cursor = args.cursor ? new Date(args.cursor).getTime() : undefined;
      const entries = listHistory({
        workspaceId: args.workspaceId,
        limit: args.limit,
        cursor,
        search: args.search,
      });
      const nextCursor =
        entries.length === args.limit && entries[entries.length - 1]
          ? new Date(entries[entries.length - 1]!.startedAt).toISOString()
          : null;
      return {
        entries: entries.map((e) => ({
          id: e.id,
          requestId: e.requestId,
          workspaceId: e.workspaceId,
          method: e.method,
          url: e.url,
          requestSnapshot: e.requestSnapshot,
          statusCode: e.statusCode,
          durationMs: e.durationMs,
          startedAt: new Date(e.startedAt).toISOString(),
          errorCode: e.errorCode,
        })),
        nextCursor,
      };
    }
    case 'history:get': {
      const { id } = input as { id: string };
      const e = getHistoryEntry(id);
      if (!e) throw new Error('History entry not found');
      return {
        id: e.id,
        requestId: e.requestId,
        workspaceId: e.workspaceId,
        method: e.method,
        url: e.url,
        requestSnapshot: e.requestSnapshot,
        statusCode: e.statusCode,
        durationMs: e.durationMs,
        startedAt: new Date(e.startedAt).toISOString(),
        errorCode: e.errorCode,
        responseHeaders: e.responseHeaders ? JSON.parse(e.responseHeaders) : null,
        responseBodyBase64: e.responseBody ? Buffer.from(e.responseBody as Buffer).toString('base64') : null,
        responseBodyTempFile: null,
        responseContentType: e.responseContentType,
        responseSizeBytes: e.responseSizeBytes,
      };
    }
    case 'history:clear': {
      const { workspaceId } = input as { workspaceId: string };
      return { cleared: clearHistory(workspaceId) };
    }

    // ──── Auth
    case 'auth:status': {
      const user = currentUser();
      return {
        loggedIn: user !== null,
        email: user?.email ?? null,
        name: user?.name ?? null,
        // F4-02 (desktop-only field): "Last edited by you".
        userId: user?.id ?? null,
      };
    }
    case 'auth:login': {
      try {
        const { email, password } = input as { email: string; password: string };
        await authLogin(email, password);
        // Kick off the sync engine now that we have a session token.
        startSync();
        return { success: true };
      } catch (e) {
        return { success: false, errorMessage: (e as Error).message };
      }
    }
    case 'auth:register': {
      try {
        await authRegister(input as { email: string; name: string; password: string });
        startSync();
        return { success: true };
      } catch (e) {
        return { success: false, errorMessage: (e as Error).message };
      }
    }
    case 'auth:google': {
      try {
        await loginWithGoogle();
        startSync();
        // The person is in the browser now: bring the app back in front.
        const win = BrowserWindow.getAllWindows()[0];
        if (win) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
        return { success: true };
      } catch (e) {
        return { success: false, errorMessage: (e as Error).message };
      }
    }
    case 'auth:googleCancel': {
      cancelGoogleSignIn();
      return { ok: true as const };
    }
    case 'auth:logout': {
      bodyCache.clear();
      stopSync();
      abortHistoryRequests(); // F4-02: a page still loading is dropped
      deepLinks.onLogout();
      await authLogout();
      return { ok: true as const };
    }

    // ──── Teams (proxied to backend; user must be logged in)
    case 'team:list':
      return teamApi('GET', '/api/teams');
    case 'team:create': {
      const { name } = input as { name: string };
      return teamApi('POST', '/api/teams', { name }).catch((e) => {
        throw voltIpcError(e);
      });
    }
    case 'team:invite': {
      const { teamId, email } = input as { teamId: string; email: string };
      return teamApi('POST', `/api/teams/${teamId}/invite`, { email }).catch((e) => {
        throw voltIpcError(e);
      });
    }
    case 'team:acceptInvite': {
      const { code } = input as { code: string };
      // Errors cross IPC as message text only, so carry the error code in it
      // ("VOLT_ERR:<code>|<message>") for the renderer to map by code.
      const accepted = await teamApi('POST', `/api/teams/invite/${encodeURIComponent(code)}/accept`).catch((e: Error & { code?: string }) => {
        throw voltIpcError(e);
      });
      // Pull in the team's workspaces right away instead of on the next tick.
      await refreshRemoteWorkspaces().catch((e) => console.warn('[sync] refresh after invite failed:', (e as Error).message));
      return accepted;
    }
    case 'team:billing': {
      const { teamId } = input as { teamId: string };
      return teamApi('GET', `/api/teams/${teamId}/billing`);
    }
    case 'team:billingCheckout': {
      const { teamId } = input as { teamId: string };
      const result = await teamApi('POST', `/api/teams/${teamId}/billing/checkout`);
      // Convenience: open the checkout page directly so the user
      // doesn't have to manually copy-paste a URL out of the modal.
      const url = (result as { url?: string })?.url;
      if (url) void shell.openExternal(url);
      return result;
    }
    case 'team:billingPortal': {
      const { teamId } = input as { teamId: string };
      const result = await teamApi('POST', `/api/teams/${teamId}/billing/portal`);
      const url = (result as { url?: string })?.url;
      if (url) void shell.openExternal(url);
      return result;
    }
    case 'team:auditLog': {
      const { teamId, limit } = input as { teamId: string; limit?: number };
      const q = limit ? `?limit=${limit}` : '';
      return teamApi('GET', `/api/teams/${teamId}/audit-log${q}`);
    }

    // ──── Globals (F3-01: per workspace; set/delete = this device only)
    case 'globals:list': {
      const { workspaceId } = input as { workspaceId: string };
      return listGlobals(workspaceId);
    }
    case 'globals:get': {
      const { workspaceId } = input as { workspaceId: string };
      return getGlobalsView(workspaceId);
    }
    case 'globals:save': {
      const { workspaceId, variables } = input as { workspaceId: string; variables: unknown[] };
      if (saveGlobals(workspaceId, variables)) notifyDirty();
      return { ok: true as const };
    }
    case 'globals:set': {
      const { workspaceId, key, value } = input as { workspaceId: string; key: string; value: unknown };
      setGlobal(workspaceId, key, globalValueText(value));
      return { ok: true as const };
    }
    case 'globals:delete': {
      const { workspaceId, key } = input as { workspaceId: string; key: string };
      deleteGlobal(workspaceId, key);
      return { ok: true as const };
    }

    // ──── Chain boards (F3-02: main owns them; synced through the registry)
    case 'chain:list': {
      const { workspaceId } = input as { workspaceId: string };
      return listChains(workspaceId);
    }
    case 'chain:get': {
      const { id } = input as { id: string };
      return getChain(id);
    }
    case 'chain:save': {
      const r = saveChain(input as { id: string; name?: string; board?: unknown; baseUpdatedAt: number });
      if (r.changed) notifyDirty();
      return r;
    }
    case 'chain:setFolder': {
      const { id, folder } = input as { id: string; folder: string | null };
      const r = setChainFolder(id, folder ?? null);
      if (r.changed) notifyDirty();
      return r;
    }
    case 'chain:create': {
      const r = createChain(input as { workspaceId: string; name: string; board?: unknown; id?: string; folder?: string | null });
      notifyDirty();
      return r;
    }
    case 'chain:delete': {
      const { id } = input as { id: string };
      if (deleteChain(id)) notifyDirty();
      return { ok: true as const };
    }
    case 'chain:setViewport': {
      const { id, viewport } = input as { id: string; viewport: unknown };
      setChainViewportLocal(id, viewport);
      return { ok: true as const };
    }
    case 'chain:importLegacy': {
      const { chains } = input as { chains: unknown[] };
      const r = await importLegacyChainBoards(chains);
      if (r.imported + r.updated > 0) notifyDirty();
      return r;
    }

    case 'oauth:ensureToken': {
      const cfg = input as Parameters<typeof ensureToken>[0];
      try {
        const t = await ensureToken(cfg);
        if (!t) {
          return {
            ok: false,
            error:
              cfg.grant === 'authorization_code'
                ? 'No OAuth token cached (or it expired and could not be refreshed). Open the Auth tab and complete the authorization code flow.'
                : 'OAuth token request returned no token.',
          };
        }
        return {
          ok: true,
          accessToken: t.accessToken,
          tokenType: t.tokenType,
          expiresAt: t.expiresAt,
        };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    }
    case 'oauth:getAuthUrl': {
      const cfg = input as Parameters<typeof buildAuthCodeUrl>[0];
      return buildAuthCodeUrl(cfg);
    }
    case 'oauth:exchangeCode': {
      const cfg = input as Parameters<typeof exchangeAuthCode>[0] & { code: string; verifier: string };
      try {
        const t = await exchangeAuthCode(cfg, cfg.code, cfg.verifier);
        if (!t) return { ok: false, error: 'Exchange failed' };
        return { ok: true, accessToken: t.accessToken };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    }

    case 'network:get': {
      const n = getNetworkSettings();
      return { proxy: { ...n.proxy, hasPassword: await hasProxyPassword() }, cookiesEnabled: n.cookiesEnabled };
    }
    case 'network:set': {
      const { proxy, cookiesEnabled } = input as {
        proxy: { mode: 'off' | 'system' | 'custom'; url: string; username: string; bypass: string; password?: string | null };
        cookiesEnabled: boolean;
      };
      try {
        const { password: proxyPassword, ...rest } = proxy;
        const n = await setNetworkSettings({ proxy: rest, cookiesEnabled, proxyPassword });
        return {
          ok: true,
          settings: { proxy: { ...n.proxy, hasPassword: await hasProxyPassword() }, cookiesEnabled: n.cookiesEnabled },
        };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
    case 'cookies:list':
      return storedJar().all();
    case 'cookies:delete':
      return { removed: storedJar().remove(input as { domain: string; name?: string; path?: string }) };
    case 'cookies:clear':
      storedJar().clear();
      return { ok: true };
    case 'autoHeaders:get':
      return getAutoHeaders();
    case 'autoHeaders:set': {
      const { items } = input as { items: Parameters<typeof setAutoHeaders>[0] };
      setAutoHeaders(items);
      return { ok: true as const };
    }

    // ──── Sync
    case 'sync:status':
      return getSyncStatus();
    case 'sync:force': {
      const { workspaceId } = input as { workspaceId?: string };
      void forceSync(workspaceId);
      return { started: true };
    }
    case 'conflict:list': {
      const { workspaceId } = input as { workspaceId: string };
      const rows = listActiveConflicts(workspaceId);
      return rows.map((r) => ({
        id: r.id,
        workspaceId: r.workspaceId,
        table: r.table as 'collection' | 'request' | 'environment' | 'globals' | 'chain_board',
        rowId: r.rowId,
        previousState: parseConflictPrevState(r.previousState),
        overwrittenByName: r.overwrittenByName,
        overwrittenByUserId: r.overwrittenByUserId,
        overwrittenAt: r.overwrittenAt,
        dismissedAt: r.dismissedAt,
      }));
    }
    case 'conflict:dismiss': {
      const { id } = input as { id: string };
      dismissConflict(id);
      return { ok: true as const };
    }
    case 'conflict:restore': {
      // "Restore mine" — re-apply the captured previousState to the local
      // row, dismiss the conflict, mark the row dirty so the next push
      // sends it back to the server. We do NOT call the backend conflict
      // log endpoint: that one's for backend-side concurrent pushes; ours
      // is a local-history of pull-overwrites.
      const { id } = input as { id: string };
      const row = getConflictById(id);
      if (!row) return { ok: false, error: 'Conflict not found.' };
      const prev = parseConflictPrevState(row.previousState) as Record<string, unknown> | null;
      if (!prev || typeof prev !== 'object') {
        return { ok: false, error: 'Conflict has no previous state.' };
      }
      try {
        if (row.table === 'collection') {
          updateCollection(row.rowId, prev as never);
        } else if (row.table === 'request') {
          updateRequest(row.rowId, prev as never);
        } else if (row.table === 'environment') {
          updateEnvironment(row.rowId, prev as never);
        } else if (row.table === 'globals') {
          // F3-01: the captured shared list (rowId = workspace id).
          saveGlobals(row.rowId, (prev as { variables?: unknown }).variables ?? []);
        } else if (row.table === 'chain_board') {
          // F3-02: the captured board `{ id, name, board }` comes back whole.
          restoreChain(row.workspaceId, row.rowId, prev);
        }
        dismissConflict(id);
        notifyDirty();
        // Force a push so the user sees their change re-applied on the
        // server within a second instead of the periodic 5s window.
        void forceSync(row.workspaceId);
        return { ok: true };
      } catch (e) {
        // F1-02: viewers get the same read-only error/hint as other writes.
        if (isReadOnlyError(e)) throw readOnlyErrorFrom(e);
        return { ok: false, error: (e as Error).message };
      }
    }

    // ──── Import
    case 'import:source': {
      const args = input as {
        workspaceId: string;
        source: 'postman' | 'insomnia' | 'openapi' | 'curl' | 'har';
        filePath?: string;
        content?: string;
      };
      return runImport(args);
    }

    // ──── Updates
    case 'update:status':
      return getUpdateStatus();
    case 'update:check':
      return checkForUpdates();
    case 'update:download':
      return downloadUpdate();
    case 'update:install':
      return { ok: installAndRestart() };
    case 'update:setAuto': {
      const { enabled } = input as { enabled: boolean };
      return setAutoUpdate(enabled);
    }

    // ──── Misc
    case 'app:info':
      return {
        version: app.getVersion(),
        platform: (process.platform === 'darwin'
          ? 'macos'
          : process.platform === 'win32'
            ? 'windows'
            : 'linux') as 'macos' | 'windows' | 'linux',
        dbPath: getDbPath(),
      };
    case 'app:openExternal': {
      const { url } = input as { url: string };
      await shell.openExternal(url);
      return { ok: true as const };
    }
    case 'app:showFilePicker': {
      const args = input as {
        filters?: { name: string; extensions: string[] }[];
      };
      const win = BrowserWindow.getFocusedWindow();
      const result = await dialog.showOpenDialog(win ?? new BrowserWindow({ show: false }), {
        properties: ['openFile'],
        filters: args.filters,
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { cancelled: true };
      }
      return { cancelled: false, filePath: result.filePaths[0] };
    }
    case 'app:readFileText': {
      const { filePath, maxBytes } = input as { filePath: string; maxBytes?: number };
      const cap = maxBytes ?? 4 * 1024 * 1024;
      try {
        const fd = fs.openSync(filePath, 'r');
        try {
          const stat = fs.fstatSync(fd);
          const toRead = Math.min(cap, stat.size);
          const buf = Buffer.alloc(toRead);
          fs.readSync(fd, buf, 0, toRead, 0);
          return {
            content: buf.toString('utf-8'),
            truncated: stat.size > toRead,
          };
        } finally {
          fs.closeSync(fd);
        }
      } catch (e) {
        return { content: '', truncated: false, error: (e as Error).message };
      }
    }

    // ──── Desktop widget
    case 'widget:favorites':
      return { requestIds: getWidgetFavorites(), supported: isWidgetSupported() };
    case 'widget:setFavorite': {
      const { requestId, favorite } = input as { requestId: string; favorite: boolean };
      return { requestIds: setWidgetFavorite(requestId, favorite) };
    }
    case 'widget:ready':
      return { ok: true };
    case 'widget:runResult': {
      const { runId, ok, error } = input as { runId: string; ok: boolean; error?: string };
      completeWidgetRun(runId, { ok, error });
      return { ok: true };
    }
    case 'mcp:chainResult': {
      const { callId, ok, result, error } = input as {
        callId: string;
        ok: boolean;
        result?: unknown;
        error?: string;
      };
      completeChainCall(callId, ok, result, error);
      return { ok: true };
    }

    default:
      throw new Error(`Unknown IPC channel: ${channel}`);
  }
}

// Heuristic: history needs a workspaceId; we infer it from the first
// non-deleted workspace if the request didn't specify one (true for ad-hoc).
// Renderer should pass workspaceId explicitly in v1.0.
function parseConflictPrevState(s: unknown): unknown {
  if (typeof s !== 'string') return s ?? null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** Original body bytes for Save / Copy: main cache, then the history row. */
function responseBytes(
  responseId: string,
): { body: Buffer | null; tempFile: string | null; contentType: string | null } | null {
  const hit = bodyCache.get(responseId);
  if (hit && (hit.body || hit.tempFile)) return hit;
  const row = getHistoryBody(responseId);
  if (row?.body) return { body: row.body, tempFile: null, contentType: row.contentType };
  return null;
}

function guessActiveWorkspace(): string | null {
  const wss = listWorkspaces();
  return wss[0]?.id ?? null;
}

/**
 * Backend proxy for team:* IPC. Requires the user to be logged in (else
 * authedFetch throws). Parses JSON; on non-2xx, throws an Error whose message
 * comes from the backend's `error.message` if present.
 */
async function teamApi(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', pathname: string, body?: unknown) {
  const res = await authedFetch(pathname, {
    method,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return { ok: true as const };
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? data?.message ?? `Request failed (${res.status})`);
    (err as Error & { code?: string }).code = data?.error?.code;
    // F8-03: 402 PLAN_LIMIT_EXCEEDED carries { limit, max, used, plan, upgradable }.
    if (data?.details !== undefined) (err as Error & { details?: unknown }).details = data.details;
    // F8: 409 ALREADY_IN_COMPANY names the other company.
    else if (typeof data?.company === 'string') (err as Error & { details?: unknown }).details = { company: data.company };
    // F8: 409 GUEST_NOT_ALLOWED names the person.
    else if (typeof data?.name === 'string') (err as Error & { details?: unknown }).details = { name: data.name };
    throw err;
  }
  return data;
}

// ─────────────────────────────────────────────────────────
// Script helpers — translate between the ResolvedRequest format used by the
// HTTP engine and the friendlier shape scripts see as `volt.request`.
// ─────────────────────────────────────────────────────────

/** Shape of `preScript` / `postScript` on the send result (ScriptOutput + test results). */
interface ScriptOutputView {
  logs: string[];
  error: string | null;
  tests: ScriptTestResult[];
}

