// Export a Chita collection (or whole workspace) to a Markdown document.
//
// The output is a single self-contained .md file — useful for sharing with
// teammates, sticking in a repo, or feeding into a static-site generator.
//
// Structure:
//   # <Root collection / workspace name>
//   <description, if any>
//
//   ## Variables  (if root has any)
//   | key | value |
//
//   ## <Subcollection name>
//   <subcollection description>
//
//   ### `METHOD` /path  — Request name
//   <request description>
//
//   **URL**
//   `https://api.example.com/...`
//
//   **Headers**
//   | key | value |
//
//   **Body** (only if body type != 'none')
//   ```language
//   ...
//   ```
//
//   **Examples** (only if request has saved examples)
//   #### Example name
//   <code block with response body>

import { resolveEffectiveAuth } from '@volt/shared';
import { bakeInheritance } from './inherit';
import {
  listCollections,
  listRequests,
} from '../db/queries';

export interface CollectionRow {
  id: string;
  parentId: string | null;
  name: string;
  description?: string;
  variables?: Array<{ key: string; value: string; secret?: boolean }>;
  sortOrder?: number;
  auth?: unknown;
  headers?: unknown;
}

type Row = { key: string; value: string; enabled?: boolean; description?: string };

export interface RequestRow {
  id: string;
  collectionId: string | null;
  name: string;
  method: string;
  url: string;
  headers: Row[];
  queryParams: Row[];
  pathVariables?: Row[];
  bodyType: string;
  body: Record<string, unknown>;
  auth: Record<string, unknown>;
  description?: string;
  examples?: Array<{
    id: string;
    name: string;
    request?: Record<string, unknown>;
    response?: Record<string, unknown> | null;
  }>;
  sortOrder?: number;
}

export interface PreparedDocs {
  rootRow: CollectionRow | null;
  rootName: string;
  rootDescription: string;
  rootVariables: NonNullable<CollectionRow['variables']>;
  requestsIn: (collectionId: string | null) => RequestRow[];
  childrenOf: (parentId: string | null) => CollectionRow[];
  /** Effective auth per request id: type plus the folder it is inherited from. */
  authInfo: Map<string, { type: string; source: string | null }>;
  /** Auth of a folder: its own type or the inherited one. */
  folderAuth: (c: CollectionRow) => { type: string; source: string | null };
}

export function prepareDocs(workspaceId: string, rootCollectionId: string | null): PreparedDocs {
  const collections = listCollections(workspaceId) as unknown as CollectionRow[];
  const rawRequests = listRequests(workspaceId) as unknown as RequestRow[];
  const byId = new Map(collections.map((c) => [c.id, c]));
  const chainOf = (collectionId: string | null): CollectionRow[] => {
    const chain: CollectionRow[] = [];
    let cur = collectionId ? byId.get(collectionId) : undefined;
    while (cur && chain.length < 100) {
      chain.push(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return chain;
  };
  const authInfo = new Map<string, { type: string; source: string | null }>();
  for (const r of rawRequests) {
    const { auth, source } = resolveEffectiveAuth(r.auth, chainOf(r.collectionId) as never);
    authInfo.set(r.id, { type: auth.type, source: source?.name ?? null });
  }
  const folderAuth = (c: CollectionRow) => {
    const { auth, source } = resolveEffectiveAuth(c.auth, chainOf(c.id) as never);
    return { type: auth.type, source: source && source.id !== c.id ? (source.name ?? null) : null };
  };
  const requests = bakeInheritance(rawRequests, collections as never);

  const included = rootCollectionId
    ? collectDescendants(rootCollectionId, collections)
    : null;
  const filteredCollections = included
    ? collections.filter((c) => included.has(c.id))
    : collections;
  const filteredRequests = included
    ? requests.filter((r) => r.collectionId && included.has(r.collectionId))
    : requests;

  const rootRow = rootCollectionId
    ? collections.find((c) => c.id === rootCollectionId) ?? null
    : null;

  const requestsIn = (collectionId: string | null): RequestRow[] => {
    return filteredRequests
      .filter((r) => (r.collectionId ?? null) === collectionId)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
  };
  const childrenOf = (parentId: string | null): CollectionRow[] => {
    return filteredCollections
      .filter((c) => c.parentId === parentId)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
  };
  return {
    rootRow,
    rootName: rootRow?.name ?? 'Chita Export',
    rootDescription: rootRow?.description ?? '',
    rootVariables: rootRow?.variables ?? [],
    requestsIn,
    childrenOf,
    authInfo,
    folderAuth,
  };
}

export function exportDocs(
  workspaceId: string,
  rootCollectionId: string | null,
): { content: string; filename: string } {
  const { rootRow, rootName, rootDescription, rootVariables, requestsIn, childrenOf, authInfo, folderAuth } =
    prepareDocs(workspaceId, rootCollectionId);

  const ctx: Ctx = { requestsIn, childrenOf, authInfo, folderAuth };
  const lines: string[] = [];
  lines.push(`# ${rootName}`);
  lines.push('');
  if (rootDescription) {
    lines.push(rootDescription);
    lines.push('');
  }
  if (rootRow) lines.push(...folderMeta(rootRow, ctx));
  if (rootVariables.length) {
    lines.push('## Variables');
    lines.push('');
    lines.push(...variableTable(rootVariables));
    lines.push('');
  }

  // Render the root's direct requests, then recurse into sub-collections.
  const rootScopeId = rootRow?.id ?? null;
  const rootScopeRequests = requestsIn(rootScopeId);
  if (rootScopeRequests.length) {
    lines.push('## Requests');
    lines.push('');
    for (const req of rootScopeRequests) {
      lines.push(...renderRequest(req, 3, ctx));
    }
  }

  for (const child of childrenOf(rootScopeId)) {
    renderCollection(child, 2, lines, ctx);
  }

  const safeName = rootName.replace(/[^a-z0-9-_]+/gi, '_');
  return {
    content: lines.join('\n'),
    filename: `${safeName}.md`,
  };
}

interface Ctx {
  requestsIn: PreparedDocs['requestsIn'];
  childrenOf: PreparedDocs['childrenOf'];
  authInfo: PreparedDocs['authInfo'];
  folderAuth: PreparedDocs['folderAuth'];
}

export function authLabel(a: { type: string; source: string | null } | undefined): string {
  if (!a || a.type === 'none') return 'No auth';
  const names: Record<string, string> = {
    bearer: 'Bearer token',
    basic: 'Basic auth',
    apiKey: 'API key',
    oauth2: 'OAuth 2.0',
  };
  return `${names[a.type] ?? a.type}${a.source ? ` (inherited from ${a.source})` : ''}`;
}

/** Folder authorization + variable names (never values) for a sub-folder. */
function folderMeta(coll: CollectionRow, ctx: Ctx): string[] {
  const out: string[] = [`**Authorization:** ${authLabel(ctx.folderAuth(coll))}`, ''];
  return out;
}

function renderCollection(coll: CollectionRow, depth: number, lines: string[], ctx: Ctx) {
  const heading = '#'.repeat(Math.min(depth, 6));
  lines.push(`${heading} ${coll.name}`);
  lines.push('');
  if (coll.description) {
    lines.push(coll.description);
    lines.push('');
  }
  lines.push(...folderMeta(coll, ctx));
  if (coll.variables?.length) {
    lines.push(...variableTable(coll.variables));
    lines.push('');
  }
  for (const req of ctx.requestsIn(coll.id)) {
    lines.push(...renderRequest(req, depth + 1, ctx));
  }
  for (const child of ctx.childrenOf(coll.id)) {
    renderCollection(child, depth + 1, lines, ctx);
  }
}

/** Header names whose literal values are never exported. */
const SECRET_NAME =
  /(secret|token|passw(or)?d|api[-_ ]?key|apikey|authorization|credential|private[-_ ]?key|session|cookie)/i;
export const SECRET_MASK = '••••••';

/** Value shown for a header / param: literal values of secret-looking names are masked. */
export function safeValue(key: string, value: string): string {
  if (!value || !SECRET_NAME.test(key)) return value ?? '';
  const stripped = value.replace(/\{\{\s*\$?[\w.-]+\s*\}\}/g, '').replace(/^\s*(Bearer|Basic)\s+/i, '').trim();
  return stripped === '' && value.includes('{{') ? value : SECRET_MASK;
}

function rowsTable(title: string, firstCol: string, rows: Row[] | undefined): string[] {
  const list = (rows ?? []).filter((r) => r.enabled !== false && r.key);
  if (!list.length) return [];
  const hasDesc = list.some((r) => r.description);
  const out = [`**${title}**`, ''];
  out.push(hasDesc ? `| ${firstCol} | Value | Description |` : `| ${firstCol} | Value |`);
  out.push(hasDesc ? '| --- | --- | --- |' : '| --- | --- |');
  for (const r of list) {
    const cells = [escapeCell(r.key), escapeCell(safeValue(r.key, r.value))];
    if (hasDesc) cells.push(escapeCell(r.description ?? ''));
    out.push(`| ${cells.join(' | ')} |`);
  }
  out.push('');
  return out;
}

function renderRequest(req: RequestRow, depth: number, ctx: Ctx): string[] {
  const heading = '#'.repeat(Math.min(depth, 6));
  const lines: string[] = [];
  lines.push(`${heading} \`${req.method.toUpperCase()}\` ${escapeMd(req.name)}`);
  lines.push('');
  if (req.description) {
    lines.push(req.description);
    lines.push('');
  }
  lines.push('**URL**');
  lines.push('');
  lines.push('```');
  lines.push(req.url);
  lines.push('```');
  lines.push('');
  lines.push(`**Authorization:** ${authLabel(ctx.authInfo.get(req.id))}`);
  lines.push('');

  lines.push(...rowsTable('Headers', 'Header', req.headers));
  lines.push(...rowsTable('Query parameters', 'Key', req.queryParams));
  lines.push(...rowsTable('Path variables', 'Key', req.pathVariables));

  if (req.bodyType !== 'none') {
    lines.push('**Body**');
    lines.push('');
    lines.push(...bodyBlock(req));
    lines.push('');
  }

  if (req.examples?.length) {
    lines.push('**Examples**');
    lines.push('');
    for (const ex of req.examples) {
      const exHeading = '#'.repeat(Math.min(depth + 1, 6));
      lines.push(`${exHeading} ${escapeMd(ex.name)}`);
      lines.push('');
      const resp = ex.response;
      if (resp && (resp as { ok?: boolean }).ok === true) {
        const status = (resp as { statusCode?: number }).statusCode;
        const ms = (resp as { durationMs?: number }).durationMs;
        const size = (resp as { bodySizeBytes?: number }).bodySizeBytes;
        const ct = (resp as { contentType?: string | null }).contentType;
        const text = (resp as { bodyText?: string | null }).bodyText;
        lines.push(
          `*Status:* \`${status ?? '?'}\` · *Duration:* ${ms ?? 0}ms · *Size:* ${size ?? 0} bytes`,
        );
        lines.push('');
        const rh = exampleHeaders(resp);
        if (rh.length) {
          lines.push('| Response header | Value |', '| --- | --- |');
          for (const [k, v] of rh) lines.push(`| ${escapeCell(k)} | ${escapeCell(safeValue(k, v))} |`);
          lines.push('');
        }
        if (text) {
          lines.push('```' + fenceLangFromMime(ct ?? ''));
          lines.push(prettyBody(text, ct ?? ''));
          lines.push('```');
          lines.push('');
        }
      } else if (resp) {
        const code = (resp as { errorCode?: string }).errorCode;
        const message = (resp as { errorMessage?: string }).errorMessage;
        lines.push(`*Error:* \`${code ?? 'failed'}\` ${message ? '— ' + message : ''}`);
        lines.push('');
      } else {
        lines.push('*(No response captured.)*');
        lines.push('');
      }
    }
  }
  return lines;
}

/** Response headers of an example, whatever shape the snapshot stored them in. */
export function exampleHeaders(resp: unknown): Array<[string, string]> {
  const h = (resp as { headers?: unknown } | null)?.headers;
  if (Array.isArray(h)) {
    return (h as unknown[])
      .map((x): [string, string] =>
        Array.isArray(x)
          ? [String(x[0] ?? ''), String(x[1] ?? '')]
          : [
              String((x as { key?: string; name?: string }).key ?? (x as { name?: string }).name ?? ''),
              String((x as { value?: string }).value ?? ''),
            ],
      )
      .filter(([k]) => k);
  }
  if (h && typeof h === 'object') {
    return Object.entries(h as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]);
  }
  return [];
}

/** Pretty-print JSON bodies (bounded: very large bodies are left as stored). */
export function prettyBody(text: string, mime: string): string {
  if (text.length > 200_000 || !(/json/i.test(mime) || /^\s*[[{]/.test(text))) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function bodyBlock(req: RequestRow): string[] {
  const b = req.body ?? {};
  switch (req.bodyType) {
    case 'raw': {
      const lang = (b.language as string | undefined) ?? '';
      const fence = '```' + lang;
      return [fence, (b.content as string) ?? '', '```'];
    }
    case 'urlencoded': {
      const fields = b.fields as Array<{ key: string; value: string; enabled?: boolean }> | undefined;
      if (!fields) return ['```', (b.content as string) ?? '', '```'];
      const out: string[] = ['| Field | Value |', '| --- | --- |'];
      for (const f of fields) {
        if (f.enabled === false) continue;
        out.push(`| ${escapeCell(f.key)} | ${escapeCell(safeValue(f.key, f.value))} |`);
      }
      return out;
    }
    case 'graphql': {
      const out = ['```graphql', (b.query as string) ?? '', '```'];
      const vars = (b.variables as string | undefined)?.trim();
      if (vars) out.push('', '**Variables**', '', '```json', vars, '```');
      return out;
    }
    case 'form': {
      const fields =
        (b.fields as Array<{ key: string; kind: 'text' | 'file'; value: string }> | undefined) ??
        [];
      const out: string[] = ['| Field | Type | Value |', '| --- | --- | --- |'];
      for (const f of fields) {
        out.push(`| ${escapeCell(f.key)} | ${f.kind} | ${escapeCell(f.kind === 'file' ? (f.value.split(/[\\/]/).pop() ?? '') : safeValue(f.key, f.value))} |`);
      }
      return out;
    }
    case 'binary':
      return ['```', `Binary file: ${((b.filePath as string) ?? '').split(/[\\/]/).pop() ?? ''}`, '```'];
    default:
      return [];
  }
}

function variableTable(vars: Array<{ key: string; value: string; secret?: boolean }>): string[] {
  if (!vars.length) return [];
  const lines = ['| Variable | Value |', '| --- | --- |'];
  for (const v of vars) {
    // F1-04: secret values are not exported.
    lines.push(`| \`${escapeCell(v.key)}\` | ${v.secret === true || SECRET_NAME.test(v.key) ? '&lt;secret&gt;' : escapeCell(v.value)} |`);
  }
  return lines;
}

function fenceLangFromMime(mime: string): string {
  if (/json/i.test(mime)) return 'json';
  if (/xml/i.test(mime)) return 'xml';
  if (/html/i.test(mime)) return 'html';
  if (/javascript|ecmascript/i.test(mime)) return 'javascript';
  return '';
}

function escapeMd(s: string): string {
  return s.replace(/([\\`*_{}[\]()#+\-!|])/g, '\\$1');
}
function escapeCell(s: string): string {
  return (s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function collectDescendants(rootId: string, all: CollectionRow[]): Set<string> {
  const out = new Set<string>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const c of all) {
      if (c.parentId && out.has(c.parentId) && !out.has(c.id)) {
        out.add(c.id);
        added = true;
      }
    }
  }
  return out;
}
