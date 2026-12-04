// F6-02 / F6-04 sharing requests (docs/decisions/F6.md): folder access and
// public documentation pages. Main forwards each call through authedFetch and
// returns the JSON; nothing is stored (no table, no cache, no timer). The
// public-page text to be published (`preview.text`) never reaches the
// renderer: main scans it against this user's own secret values (the F5
// scan) and returns only counts and the secret key names.

import type { DocsPreview, FolderAccessOutput, PublishedDocList, PublishedDocView } from '@volt/shared';

import type { DocsPreviewView, PublishedDoc, ShareCall, ShareErrorCode, ShareResult } from '../../../src/lib/share-types';
import { isNetworkError } from '../history';
import type { SecretHit } from '../collab/secrets';

export interface ShareClientDeps {
  authedFetch(path: string, init?: RequestInit): Promise<Response>;
  signedIn(): boolean;
  /** Secret values of the workspace found in `text` (local DB, main only). */
  findSecrets(workspaceId: string, text: string): SecretHit[];
  /** Public origin of the backend (pages live at `${base}/d/<slug>`). */
  base(): string;
  openExternal(url: string): Promise<unknown> | void;
}

const REQUEST_TIMEOUT_MS = 30_000;

async function serverCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown } } | null;
    return typeof body?.error?.code === 'string' ? body.error.code : undefined;
  } catch {
    return undefined;
  }
}

export async function shareErrorFor(res: Response): Promise<Exclude<ShareErrorCode, 'HAS_SECRET'>> {
  if (res.status === 401) return 'SIGNED_OUT';
  const code = await serverCode(res);
  switch (res.status) {
    case 402:
      return 'PLAN_LIMIT';
    case 403:
      if (code === 'PLAN_READ_ONLY') return 'PLAN_READ_ONLY';
      if (code === 'PLAN_LIMIT_EXCEEDED') return 'PLAN_LIMIT';
      return 'FORBIDDEN';
    case 404:
      // Nest's plain 404 = a server without the route.
      return !code || code === 'HTTP_404' ? 'UNSUPPORTED' : 'NOT_FOUND';
    case 422:
      return code === 'DOCS_TOO_LARGE' ? 'TOO_LARGE' : 'ERROR';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'ERROR';
  }
}

/** `${base}${path}` with the base's trailing slashes dropped. */
export function pageUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

export function createShareClient(deps: ShareClientDeps) {
  async function request<T>(path: string, init?: RequestInit): Promise<ShareResult<T>> {
    if (!deps.signedIn()) return { ok: false, code: 'SIGNED_OUT' };
    try {
      const res = await deps.authedFetch(path, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!res.ok) return { ok: false, code: await shareErrorFor(res), status: res.status };
      const text = await res.text();
      return { ok: true, data: (text ? JSON.parse(text) : {}) as T };
    } catch (err) {
      return { ok: false, code: isNetworkError(err) ? 'OFFLINE' : 'ERROR' };
    }
  }

  const withUrl = (d: PublishedDocView): PublishedDoc => ({ ...d, url: pageUrl(deps.base(), d.path) });
  const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

  async function preview(workspaceId: string, collectionId: string, bodies: boolean): Promise<ShareResult<DocsPreview>> {
    return request<DocsPreview>('/api/docs/preview', json('POST', { workspaceId, collectionId, options: { bodies } }));
  }

  return {
    async call(input: Exclude<ShareCall, { op: 'state' | 'linkBase' }>): Promise<ShareResult<unknown>> {
      switch (input.op) {
        case 'docs:list': {
          const res = await request<PublishedDocList>(`/api/docs/publish?workspaceId=${encodeURIComponent(input.workspaceId)}`);
          return res.ok ? { ok: true, data: (res.data.items ?? []).map(withUrl) } : res;
        }
        case 'docs:preview': {
          const res = await preview(input.workspaceId, input.collectionId, input.bodies);
          if (!res.ok) return res;
          const { text, ...counts } = res.data;
          const secretKeys = [...new Set(deps.findSecrets(input.workspaceId, text ?? '').map((h) => h.key))];
          const view: DocsPreviewView = { ...counts, secretKeys };
          return { ok: true, data: view };
        }
        case 'docs:publish': {
          // Secret gate: unless the user chose "Publish anyway", the text that
          // would go public is checked again here, whatever the renderer showed.
          if (!input.allowSecret) {
            const pre = await preview(input.workspaceId, input.collectionId, input.bodies);
            if (!pre.ok) return pre;
            const keys = [...new Set(deps.findSecrets(input.workspaceId, pre.data.text ?? '').map((h) => h.key))];
            if (keys.length > 0) return { ok: false, code: 'HAS_SECRET', keys };
          }
          const res = await request<PublishedDocView>(
            '/api/docs/publish',
            json('POST', { workspaceId: input.workspaceId, collectionId: input.collectionId, options: { bodies: input.bodies } }),
          );
          if (!res.ok) return res;
          const doc = withUrl(res.data);
          if (input.openAfter) {
            try {
              await deps.openExternal(doc.url);
            } catch {
              /* the page is published; opening the browser is a courtesy */
            }
          }
          return { ok: true, data: doc };
        }
        case 'docs:unpublish':
          return request<unknown>(
            `/api/docs/publish?workspaceId=${encodeURIComponent(input.workspaceId)}&collectionId=${encodeURIComponent(input.collectionId)}`,
            { method: 'DELETE' },
          );
        case 'folder:access':
          return request<FolderAccessOutput>(
            '/api/sync/folder-access',
            json('PUT', { workspaceId: input.workspaceId, collectionId: input.collectionId, editors: input.editors }),
          );
      }
    },
  };
}
