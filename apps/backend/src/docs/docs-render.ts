// F6-04: renders the published page once, at publish time (docs/decisions/F6.md).
// Pure: rows in, HTML + plain text out. The page has no script and no inline
// style (CSP `default-src 'none'; style-src 'self'`). Everything that comes
// from the workspace is HTML-escaped; markdown goes through the shared safe
// renderer. Nothing secret-looking is emitted (see redact.ts); variables,
// scripts and auth values are never read.

import { DOCS_MAX_BODY_BYTES } from '@volt/shared';
import { escapeHtml, renderDocsMarkdown } from '@volt/shared/docs-markdown';
import { Redactions, redactUrl, redactValue } from './redact';

export interface DocsRequestRow {
  id: string;
  collectionId: string | null;
  name: string;
  method: string;
  url: string;
  headers: unknown;
  queryParams: unknown;
  pathVariables: unknown;
  bodyType: string;
  body: unknown;
  auth: unknown;
  description: string;
  examples: unknown;
  sortOrder: number;
}

export interface DocsFolderRow {
  id: string;
  parentId: string | null;
  name: string;
  description: string;
  sortOrder: number;
}

export interface DocsPage {
  html: string;
  /** Plain text of everything on the page (for the desktop secret scan). */
  text: string;
  folders: number;
  requests: number;
  redactions: number;
  htmlBytes: number;
}

/** Folder depth rendered; deeper folders are flattened into their ancestor. */
const MAX_DEPTH = 32;
const MAX_EXAMPLES = 20;
const MAX_ROWS = 100;

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? v.filter(isRow).slice(0, MAX_ROWS * 5) : []);
const enabled = (r: Row) => r.enabled !== false && r.enabled !== 'false';

/** Cut `s` to the byte cap of one body (on a character boundary). */
export function boundText(s: string, max = DOCS_MAX_BODY_BYTES): string {
  if (Buffer.byteLength(s, 'utf8') <= max) return s;
  let cut = s.slice(0, max);
  while (Buffer.byteLength(cut, 'utf8') > max) cut = cut.slice(0, -1);
  return `${cut}\n… (truncated)`;
}

class Out {
  readonly text: string[] = [];
  readonly red = new Redactions();
  /** HTML-escaped copy of `s`; `s` also goes to the plain text. */
  e(s: string): string {
    if (s) this.text.push(s);
    return escapeHtml(s);
  }
  md(s: string): string {
    if (!s.trim()) return '';
    this.text.push(s);
    return `<div class="md">${renderDocsMarkdown(s)}</div>`;
  }
}

function table(head: string[], rows: string[][]): string {
  if (rows.length === 0) return '';
  const th = head.map((h) => `<th>${h}</th>`).join('');
  const body = rows
    .slice(0, MAX_ROWS)
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('');
  return `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

function kvRows(o: Out, list: unknown): string[][] {
  const out: string[][] = [];
  for (const r of rowsOf(list)) {
    if (!enabled(r)) continue;
    const key = str(r.key);
    if (!key) continue;
    out.push([`<code>${o.e(key)}</code>`, o.e(redactValue(key, str(r.value), o.red)), o.e(str(r.description))]);
  }
  return out;
}

function pre(o: Out, label: string, content: string): string {
  const text = boundText(content);
  return `<p class="label">${label}</p><pre><code>${o.e(text)}</code></pre>`;
}

function bodyHtml(o: Out, row: DocsRequestRow): string {
  const b = isRow(row.body) ? row.body : {};
  switch (b.type) {
    case 'raw':
      return pre(o, `Body (${o.e(str(b.language) || 'text')})`, str(b.content));
    case 'graphql': {
      const vars = str(b.variables);
      return pre(o, 'Body (GraphQL)', str(b.query)) + (vars ? pre(o, 'Variables', vars) : '');
    }
    case 'form':
    case 'urlencoded': {
      const rows: string[][] = [];
      for (const f of rowsOf(b.fields)) {
        if (!enabled(f) || !str(f.key)) continue;
        const key = str(f.key);
        const value = f.kind === 'file' ? '(file)' : redactValue(key, str(f.value), o.red);
        rows.push([`<code>${o.e(key)}</code>`, o.e(value)]);
      }
      return rows.length ? `<p class="label">Body (${b.type === 'form' ? 'form data' : 'URL encoded'})</p>${table(['Field', 'Value'], rows)}` : '';
    }
    default:
      return '';
  }
}

function examplesHtml(o: Out, list: unknown): string {
  const parts: string[] = [];
  for (const ex of rowsOf(list).slice(0, MAX_EXAMPLES)) {
    const name = str(ex.name);
    const resp = isRow(ex.response) ? ex.response : null;
    if (!name && !resp) continue;
    const status = typeof resp?.statusCode === 'number' ? ` · ${resp.statusCode}` : '';
    const type = str(resp?.contentType);
    const bodyText = str(resp?.bodyText);
    parts.push(
      `<div class="example"><p class="label">Example: ${o.e(name)}${status}${type ? ` · ${o.e(type)}` : ''}</p>` +
        (bodyText ? `<pre><code>${o.e(boundText(bodyText))}</code></pre>` : '') +
        `</div>`,
    );
  }
  return parts.join('');
}

/** Render the collection `rootId` (its subtree) to one page. */
export function renderDocsPage(input: {
  rootId: string;
  folders: DocsFolderRow[];
  requests: DocsRequestRow[];
  options: { bodies: boolean };
  publishedAt: Date;
}): DocsPage {
  const o = new Out();
  const byParent = new Map<string, DocsFolderRow[]>();
  const byId = new Map<string, DocsFolderRow>();
  for (const f of input.folders) {
    byId.set(f.id, f);
    if (f.parentId) (byParent.get(f.parentId) ?? byParent.set(f.parentId, []).get(f.parentId)!).push(f);
  }
  const reqByFolder = new Map<string, DocsRequestRow[]>();
  for (const r of input.requests) {
    if (!r.collectionId) continue;
    (reqByFolder.get(r.collectionId) ?? reqByFolder.set(r.collectionId, []).get(r.collectionId)!).push(r);
  }
  const order = <T extends { sortOrder: number; name: string }>(a: T[]) =>
    [...a].sort((x, y) => x.sortOrder - y.sortOrder || x.name.localeCompare(y.name));

  const root = byId.get(input.rootId);
  const title = root?.name || 'Documentation';
  let n = 0;
  let folderCount = 0;
  let requestCount = 0;
  const toc: string[] = [];
  const sections: string[] = [];
  const seen = new Set<string>();

  const walk = (f: DocsFolderRow, depth: number, isRoot: boolean): void => {
    if (seen.has(f.id)) return; // cycle guard
    seen.add(f.id);
    folderCount += 1;
    const id = `f${++n}`;
    const h = Math.min(6, depth + 1);
    if (!isRoot) {
      toc.push(`<li class="toc-folder"><a href="#${id}">${o.e(f.name)}</a></li>`);
      sections.push(`<section class="folder" id="${id}"><h${h}>${o.e(f.name)}</h${h}>${o.md(f.description)}`);
    }
    for (const r of order(reqByFolder.get(f.id) ?? [])) {
      requestCount += 1;
      const rid = `r${requestCount}`;
      toc.push(`<li><a href="#${rid}">${o.e(r.name)}</a></li>`);
      const m = /^[A-Z]{1,10}$/.test(r.method) ? r.method : 'OTHER';
      const auth = isRow(r.auth) ? str(r.auth.type) : '';
      const rh = Math.min(6, h + 1);
      sections.push(
        `<section class="req" id="${rid}"><h${rh}>${o.e(r.name)}</h${rh}>` +
          `<p class="line"><span class="m m-${m}">${o.e(r.method)}</span> <code class="url">${o.e(redactUrl(r.url, o.red))}</code></p>` +
          o.md(r.description) +
          (auth && auth !== 'none' ? `<p class="meta">Authentication: ${o.e(auth === 'inherit' ? 'inherited from the folder' : auth)}</p>` : '') +
          (() => {
            const t = table(['Parameter', 'Value', 'Description'], kvRows(o, r.queryParams));
            return t ? `<p class="label">Query parameters</p>${t}` : '';
          })() +
          (() => {
            const t = table(['Variable', 'Value', 'Description'], kvRows(o, r.pathVariables));
            return t ? `<p class="label">Path variables</p>${t}` : '';
          })() +
          (() => {
            const t = table(['Header', 'Value', 'Description'], kvRows(o, r.headers));
            return t ? `<p class="label">Headers</p>${t}` : '';
          })() +
          (input.options.bodies ? bodyHtml(o, r) + examplesHtml(o, r.examples) : '') +
          `</section>`,
      );
    }
    if (depth < MAX_DEPTH) {
      for (const c of order(byParent.get(f.id) ?? [])) walk(c, depth + 1, false);
    }
    if (!isRoot) sections.push('</section>');
  };

  if (root) walk(root, 1, true);

  const date = input.publishedAt.toISOString().slice(0, 10);
  const head = `<h1>${o.e(title)}</h1>${root ? o.md(root.description) : ''}`;
  const html =
    `<!doctype html>\n<html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">` +
    `<title>${escapeHtml(title)}</title><link rel="stylesheet" href="/d/app.css"></head><body>` +
    `<a class="skip" href="#content">Skip to content</a>` +
    `<div class="layout"><nav aria-label="Contents"><details open><summary>Contents</summary><ul>${toc.join('')}</ul></details></nav>` +
    `<main id="content">${head}${sections.join('')}</main></div>` +
    `<footer>Documentation created with Chita · Last updated ${date} (UTC)</footer></body></html>\n`;

  return {
    html,
    text: o.text.join('\n'),
    folders: folderCount,
    requests: requestCount,
    redactions: o.red.count,
    htmlBytes: Buffer.byteLength(html, 'utf8'),
  };
}

/** Folders of the subtree rooted at `rootId` (BFS, cycle-safe, bounded depth). */
export function subtreeIds(all: Array<{ id: string; parentId: string | null }>, rootId: string, maxDepth = 64): string[] {
  const kids = new Map<string, string[]>();
  for (const f of all) if (f.parentId) (kids.get(f.parentId) ?? kids.set(f.parentId, []).get(f.parentId)!).push(f.id);
  const out: string[] = [];
  const seen = new Set<string>([rootId]);
  let level = [rootId];
  for (let d = 0; level.length && d < maxDepth; d++) {
    out.push(...level);
    const next: string[] = [];
    for (const id of level) for (const c of kids.get(id) ?? []) if (!seen.has(c)) {
        seen.add(c);
        next.push(c);
      }
    level = next;
  }
  return out;
}
