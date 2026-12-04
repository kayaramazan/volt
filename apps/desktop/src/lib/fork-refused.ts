// Reads the refused-row list of a merge error body. No `@/` imports: the
// electron main build uses this file (electron/core/fork/client.ts).

import type { ForkRefusal, ForkSubfolder } from './fork-types';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Reads an error body's refused list from a 403/422 body (tolerant of the exact nesting). */
export function parseRefused(body: unknown): ForkRefusal[] {
  // The backend spreads AppError extra into the body: `details.refused`.
  const b = body as { refused?: unknown; details?: { refused?: unknown }; error?: { refused?: unknown; details?: { refused?: unknown } } } | null;
  const raw = b?.details?.refused ?? b?.refused ?? b?.error?.refused ?? b?.error?.details?.refused;
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 20).flatMap((r) => {
    if (!isPlainObject(r)) return [];
    return [
      {
        ...(typeof r.table === 'string' ? { table: r.table } : {}),
        ...(typeof r.rowId === 'string' ? { rowId: r.rowId } : {}),
        ...(typeof r.reason === 'string' ? { reason: r.reason } : {}),
        ...(typeof r.limit === 'string' ? { limit: r.limit } : {}),
        ...(typeof r.max === 'number' ? { max: r.max } : {}),
      },
    ];
  });
}


/** `details.subfolders` of a MERGE_TOO_LARGE body: [{rowId, name, count}], at most 50. */
export function parseSubfolders(body: unknown): ForkSubfolder[] {
  const raw = (body as { details?: { subfolders?: unknown } } | null)?.details?.subfolders;
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 50).flatMap((r) =>
    isPlainObject(r) && typeof r.rowId === 'string' && typeof r.name === 'string' && typeof r.count === 'number'
      ? [{ rowId: r.rowId, name: r.name, count: r.count }]
      : [],
  );
}
