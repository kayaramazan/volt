// Collection runner (desktop): sends every request of a folder in sidebar
// order through the same path as the Send button (prepareSavedSend →
// request:send), so variables, auth, scripts and history behave the same.

import {
  orderRunItems,
  runItems,
  type RunItem,
  type RunOptions,
  type RunStepResult,
  type RunSummary,
} from '@volt/shared';

import { prepareSavedSend } from '@/lib/send-saved';
import { voltApi } from '@/lib/volt-api';

type Row = Record<string, unknown>;

/** Requests the runner sends for a folder (null = whole workspace). gRPC is not runnable here. */
export async function loadRunItems(workspaceId: string, folderId: string | null): Promise<RunItem[]> {
  const [collections, requests] = (await Promise.all([
    voltApi['collection:list']({ workspaceId }),
    voltApi['apiRequest:list']({ workspaceId }),
  ])) as [Row[], Row[]];
  const http = (requests ?? []).filter(
    (r) => (r.bodyType ?? (r.body as { type?: string } | undefined)?.type) !== 'grpc',
  );
  return orderRunItems(
    folderId,
    (collections ?? []).map((c) => ({
      id: c.id as string,
      parentId: (c.parentId as string | null) ?? null,
      name: (c.name as string) ?? '',
      sortOrder: c.sortOrder as number | undefined,
    })),
    http.map((r) => ({
      id: r.id as string,
      collectionId: (r.collectionId as string | null) ?? null,
      name: (r.name as string) ?? '',
      method: (r.method as string) ?? 'GET',
      sortOrder: r.sortOrder as number | undefined,
    })),
  );
}

export interface FolderRunHandle {
  cancelled: boolean;
  inFlightId: string | null;
}

export function stopFolderRun(handle: FolderRunHandle): void {
  handle.cancelled = true;
  if (handle.inFlightId) void voltApi['request:cancel']({ inFlightId: handle.inFlightId }).catch(() => {});
}

export async function runFolder(
  items: RunItem[],
  options: RunOptions,
  handle: FolderRunHandle,
  on: { start(item: RunItem, iteration: number): void; step(step: RunStepResult): void },
): Promise<{ steps: RunStepResult[]; summary: RunSummary }> {
  return runItems(items, options, {
    cancelled: () => handle.cancelled,
    onStart: on.start,
    onStep: on.step,
    async sendOne(item, ctx) {
      const base: RunStepResult = {
        iteration: ctx.iteration,
        requestId: item.id,
        name: item.name,
        path: item.path,
        method: item.method,
        url: '',
        status: null,
        durationMs: 0,
        sizeBytes: 0,
        error: null,
        tests: [],
      };
      const prepared = await prepareSavedSend(item.id, 'runner', undefined, {
        index: ctx.iteration,
        count: ctx.count,
        data: ctx.data,
      });
      if (!prepared.ok) return { ...base, error: prepared.error };
      const { input } = prepared;
      base.url = (input.request as { url: string }).url;
      handle.inFlightId = input.inFlightId;
      let out: Awaited<ReturnType<(typeof voltApi)['request:send']>>;
      try {
        out = await voltApi['request:send'](input);
      } catch (e) {
        return { ...base, error: e instanceof Error ? e.message : String(e) };
      } finally {
        handle.inFlightId = null;
      }
      const o = out as {
        ok: boolean;
        statusCode?: number;
        bodySizeBytes?: number;
        errorMessage?: string;
        timing?: { totalMs?: number } | null;
        preScript?: { error: string | null; tests?: RunStepResult['tests'] };
        postScript?: { error: string | null; tests?: RunStepResult['tests'] };
        sentRequest?: { url?: string; method?: string };
      };
      const scriptError = o.preScript?.error
        ? `Pre-request script: ${o.preScript.error}`
        : o.postScript?.error
          ? `Post-response script: ${o.postScript.error}`
          : null;
      return {
        ...base,
        url: o.sentRequest?.url ?? base.url,
        method: o.sentRequest?.method ?? base.method,
        status: o.ok ? (o.statusCode ?? null) : null,
        durationMs: o.timing?.totalMs ?? 0,
        sizeBytes: o.ok ? (o.bodySizeBytes ?? 0) : 0,
        error: o.ok ? scriptError : (o.errorMessage ?? 'Request failed'),
        tests: [...(o.preScript?.tests ?? []), ...(o.postScript?.tests ?? [])],
      };
    },
  });
}
