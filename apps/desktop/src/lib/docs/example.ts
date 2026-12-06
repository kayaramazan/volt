// Read a saved RequestExample (loose shape) into what the docs page shows.

import { displayHeaderValue } from './snippet';

export interface ExampleView {
  id: string;
  name: string;
  ok: boolean;
  status: number | null;
  durationMs: number | null;
  headers: Array<[string, string]>;
  body: string;
  contentType: string;
  error: string | null;
}

/** Bodies above this are shown as stored (no JSON re-parse on the UI thread). */
const PRETTY_MAX = 200_000;
/** Bodies above this are cut for display. */
export const EXAMPLE_BODY_MAX = 100_000;

export function prettyBody(text: string, contentType: string): string {
  if (text.length > PRETTY_MAX) return text;
  if (!(/json/i.test(contentType) || /^\s*[[{]/.test(text))) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function headerPairs(h: unknown): Array<[string, string]> {
  if (Array.isArray(h)) {
    return h
      .map((x): [string, string] =>
        Array.isArray(x)
          ? [String(x[0] ?? ''), String(x[1] ?? '')]
          : [String((x as { key?: string; name?: string })?.key ?? (x as { name?: string })?.name ?? ''), String((x as { value?: string })?.value ?? '')],
      )
      .filter(([k]) => k);
  }
  if (h && typeof h === 'object') {
    return Object.entries(h as Record<string, unknown>).map(([k, v]): [string, string] => [
      k,
      Array.isArray(v) ? v.join(', ') : String(v),
    ]);
  }
  return [];
}

export function readExample(ex: { id?: unknown; name?: unknown; response?: unknown }): ExampleView {
  const r = (ex.response ?? null) as Record<string, unknown> | null;
  const contentType = String(r?.contentType ?? '');
  const raw = typeof r?.bodyText === 'string' ? (r.bodyText as string) : '';
  const body = prettyBody(raw.length > EXAMPLE_BODY_MAX ? raw.slice(0, EXAMPLE_BODY_MAX) + '\n…' : raw, contentType);
  const ok = r?.ok === true;
  return {
    id: String(ex.id ?? ''),
    name: String(ex.name ?? 'Example'),
    ok,
    status: typeof r?.statusCode === 'number' ? (r.statusCode as number) : null,
    durationMs: typeof r?.durationMs === 'number' ? (r.durationMs as number) : null,
    headers: headerPairs(r?.headers).map(([k, v]) => [k, displayHeaderValue(k, v)]),
    body,
    contentType,
    error: r && !ok ? String(r.errorMessage ?? r.errorCode ?? 'failed') : null,
  };
}
