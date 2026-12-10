// Translate between the engine's ResolvedRequest / EngineOutput and the shapes
// scripts see as pm.request / pm.response. Host-free: shared by the desktop
// send handler and the CLI runner.

import type { ResolvedRequest, ResponseBodyPayload } from '@volt/shared';

import type { EngineOutput } from '../http/engine-core';

import type { ScriptRequestView, ScriptResponseView } from './sandbox';

export function toScriptRequestView(req: ResolvedRequest): ScriptRequestView {
  return {
    method: req.method,
    url: req.url,
    headers: Object.entries(req.headers ?? {}).map(([key, value]) => ({
      key,
      value: String(value),
      enabled: true,
    })),
    queryParams: [], // already merged into URL by client-side resolveLocally
    bodyType: req.body?.type ?? 'none',
    body: req.body,
    // The renderer may still attach the unresolved auth block; scripts can read it.
    auth: (req as ResolvedRequest & { auth?: unknown }).auth,
  };
}

export function applyScriptRequestView(req: ResolvedRequest, view: ScriptRequestView) {
  // Script output isn't validated here; the engine rejects bad values at send time.
  req.method = view.method as ResolvedRequest['method'];
  req.url = view.url;
  // Rebuild the headers map from the (possibly mutated) array. Honor the
  // `enabled` flag so users can disable a header from a script.
  const headers: Record<string, string> = {};
  for (const h of view.headers ?? []) {
    if (h && h.key && h.enabled !== false) headers[h.key] = String(h.value ?? '');
  }
  req.headers = headers;
  req.body = view.body as ResolvedRequest['body'];
}

export function toScriptResponseView(
  output: EngineOutput,
  display: ResponseBodyPayload | null,
): ScriptResponseView {
  if (!output.ok) {
    return {
      ok: false,
      status: null,
      statusText: '',
      headers: [],
      text: output.errorMessage ?? null,
      json: null,
      size: 0,
      durationMs: output.timing?.totalMs ?? 0,
    };
  }
  // Reuse the text already decoded for the viewer instead of decoding again.
  const text = !output.body?.length
    ? null
    : display?.kind === 'text'
      ? display.text
      : output.body.toString('utf-8');
  let json: unknown = null;
  if (text && /json/i.test(output.bodyContentType ?? '')) {
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
  }
  return {
    ok: true,
    status: output.statusCode,
    statusText: output.statusText ?? '',
    headers: output.headers ?? [],
    text,
    json,
    size: output.bodySizeBytes ?? 0,
    durationMs: output.timing?.totalMs ?? 0,
  };
}

export function emptyTiming() {
  return {
    dnsMs: null,
    tcpMs: null,
    tlsMs: null,
    ttfbMs: null,
    downloadMs: null,
    totalMs: 0,
  };
}
