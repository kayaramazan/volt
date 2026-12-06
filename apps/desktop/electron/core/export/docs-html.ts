// Export a folder subtree as ONE self-contained HTML file: inline CSS, no
// scripts, light/dark via prefers-color-scheme. Content mirrors the docs page.
// Every user string is escaped; descriptions go through the shared markdown
// renderer (which escapes raw HTML). Secrets are never written (see docs.ts).

import { renderDocsMarkdown, escapeHtml as esc } from '@volt/shared/docs-markdown';
import {
  authLabel,
  exampleHeaders,
  prepareDocs,
  prettyBody,
  safeValue,
  type CollectionRow,
  type PreparedDocs,
  type RequestRow,
} from './docs';

const CSS = `
:root{--bg:#fff;--fg:#1c1e21;--muted:#6b7280;--line:#e5e7eb;--code:#f4f5f7;--accent:#2563eb}
@media (prefers-color-scheme:dark){:root{--bg:#14161a;--fg:#e6e8eb;--muted:#9aa3af;--line:#2a2e35;--code:#1d2026;--accent:#6ea8fe}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.wrap{display:grid;grid-template-columns:260px minmax(0,1fr);max-width:1200px;margin:0 auto}
nav{position:sticky;top:0;align-self:start;max-height:100vh;overflow:auto;padding:24px 16px;border-right:1px solid var(--line);font-size:13px}
nav ul{list-style:none;margin:0;padding-left:12px}nav>ul{padding-left:0}
nav a{color:var(--fg);text-decoration:none;display:block;padding:2px 0}nav a:hover{color:var(--accent)}
main{padding:24px 32px;min-width:0}
@media (max-width:800px){.wrap{display:block}nav{position:static;max-height:none;border-right:0;border-bottom:1px solid var(--line)}}
h1{font-size:26px;margin:0 0 8px}h2{font-size:20px;margin:32px 0 8px;border-bottom:1px solid var(--line);padding-bottom:4px}
h3{font-size:16px;margin:28px 0 6px}h4{font-size:13px;margin:16px 0 6px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.m{display:inline-block;font:600 11px ui-monospace,Menlo,monospace;padding:1px 6px;border-radius:4px;border:1px solid var(--line);margin-right:6px}
.url,pre,code{font-family:ui-monospace,Menlo,monospace;font-size:12.5px}
.url{background:var(--code);padding:6px 10px;border-radius:6px;word-break:break-all}
.var{color:var(--accent)}
pre{background:var(--code);padding:10px 12px;border-radius:6px;overflow:auto;white-space:pre-wrap;word-break:break-word}
table{border-collapse:collapse;width:100%;margin:4px 0 8px;font-size:13px}
th,td{text-align:left;border:1px solid var(--line);padding:4px 8px;vertical-align:top;word-break:break-word}
th{background:var(--code);font-weight:600}
.muted{color:var(--muted)}
.prose p{margin:6px 0}.prose pre{margin:8px 0}.prose img{max-width:100%}
section.req{border-top:1px solid var(--line);margin-top:24px;padding-top:4px}
`;

/** `{{var}}` tokens highlighted; everything else escaped. */
function urlHtml(url: string): string {
  return esc(url).replace(/\{\{\s*\$?[\w.-]+\s*\}\}/g, (m) => `<span class="var">${m}</span>`);
}

function table(head: string[], rows: string[][]): string {
  return (
    `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>` +
    rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') +
    '</tbody></table>'
  );
}

type Row = { key: string; value: string; enabled?: boolean; description?: string };
function rowsHtml(title: string, rows: Row[] | undefined): string {
  const list = (rows ?? []).filter((r) => r.enabled !== false && r.key);
  if (!list.length) return '';
  return (
    `<h4>${esc(title)}</h4>` +
    table(
      ['Key', 'Value', 'Description'],
      list.map((r) => [r.key, safeValue(r.key, r.value), r.description ?? '']),
    )
  );
}

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? '';
}

function bodyHtml(req: RequestRow): string {
  const b = (req.body ?? {}) as Record<string, unknown>;
  switch (req.bodyType) {
    case 'raw':
      return `<h4>Body (${esc(String(b.language ?? 'text'))})</h4><pre>${esc(String(b.content ?? ''))}</pre>`;
    case 'urlencoded':
    case 'form': {
      const fields = ((b.fields as Array<{ key: string; value: string; kind?: string; enabled?: boolean }>) ?? []).filter(
        (f) => f.enabled !== false && f.key,
      );
      return (
        `<h4>Body (${req.bodyType === 'form' ? 'form-data' : 'x-www-form-urlencoded'})</h4>` +
        table(
          ['Key', 'Value'],
          fields.map((f) => [f.key, f.kind === 'file' ? basename(f.value) : safeValue(f.key, f.value)]),
        )
      );
    }
    case 'graphql': {
      const vars = String(b.variables ?? '').trim();
      return (
        `<h4>Body (GraphQL)</h4><pre>${esc(String(b.query ?? ''))}</pre>` +
        (vars ? `<h4>Variables</h4><pre>${esc(vars)}</pre>` : '')
      );
    }
    case 'binary':
      return `<h4>Body</h4><p class="muted">Binary file: ${esc(basename(String(b.filePath ?? '')))}</p>`;
    default:
      return '';
  }
}

function examplesHtml(req: RequestRow): string {
  if (!req.examples?.length) return '';
  let out = '<h4>Examples</h4>';
  for (const ex of req.examples) {
    out += `<p><strong>${esc(ex.name)}</strong></p>`;
    const resp = ex.response as Record<string, unknown> | null | undefined;
    if (resp && resp.ok === true) {
      out += `<p class="muted">Status ${esc(String(resp.statusCode ?? '?'))}${resp.durationMs != null ? ` · ${esc(String(resp.durationMs))} ms` : ''}</p>`;
      const rh = exampleHeaders(resp);
      if (rh.length) out += table(['Response header', 'Value'], rh.map(([k, v]) => [k, safeValue(k, v)]));
      const text = resp.bodyText as string | null | undefined;
      if (text) out += `<pre>${esc(prettyBody(text, String(resp.contentType ?? '')))}</pre>`;
    } else if (resp) {
      out += `<p class="muted">Error ${esc(String(resp.errorCode ?? 'failed'))} ${esc(String(resp.errorMessage ?? ''))}</p>`;
    } else {
      out += '<p class="muted">No response captured.</p>';
    }
  }
  return out;
}

function descHtml(md: string | undefined): string {
  return md ? `<div class="prose">${renderDocsMarkdown(md)}</div>` : '';
}

export function exportDocsHtml(
  workspaceId: string,
  rootCollectionId: string | null,
): { content: string; filename: string } {
  const p = prepareDocs(workspaceId, rootCollectionId);
  return { content: renderDocsHtml(p), filename: `${p.rootName.replace(/[^a-z0-9-_]+/gi, '_')}.html` };
}

/** Pure renderer over the prepared data (unit-tested without a DB). */
export function renderDocsHtml(p: PreparedDocs): string {
  const toc: string[] = [];
  const body: string[] = [];
  let seq = 0;

  const folder = (c: CollectionRow, depth: number, isRoot: boolean) => {
    const id = `s${seq++}`;
    const level = Math.min(depth + 1, 4);
    const tag = isRoot ? 'h1' : `h${Math.max(2, level)}`;
    toc.push(`<li><a href="#${id}">${esc(c.name)}</a><ul>`);
    body.push(`<${tag} id="${id}">${esc(c.name)}</${tag}>`);
    body.push(descHtml(c.description));
    body.push(`<p class="muted">Authorization: ${esc(authLabel(p.folderAuth(c)))}</p>`);
    const vars = c.variables ?? [];
    if (vars.length) {
      body.push(
        '<h4>Variables</h4>' +
          table(
            ['Variable', 'Value'],
            vars.map((v) => [v.key, v.secret === true || /secret|token|passw|key/i.test(v.key) ? '<secret>' : v.value]),
          ),
      );
    }
    for (const sub of p.childrenOf(c.id)) folder(sub, depth + 1, false);
    for (const r of p.requestsIn(c.id)) request(r);
    toc.push('</ul></li>');
  };

  const request = (r: RequestRow) => {
    const id = `s${seq++}`;
    toc.push(`<li><a href="#${id}"><span class="m">${esc(r.method.toUpperCase())}</span>${esc(r.name)}</a></li>`);
    body.push(
      `<section class="req" id="${id}"><h3><span class="m">${esc(r.method.toUpperCase())}</span>${esc(r.name)}</h3>` +
        descHtml(r.description) +
        `<div class="url">${urlHtml(r.url)}</div>` +
        `<p class="muted">Authorization: ${esc(authLabel(p.authInfo.get(r.id)))}</p>` +
        rowsHtml('Headers', r.headers) +
        rowsHtml('Query params', r.queryParams) +
        rowsHtml('Path variables', r.pathVariables) +
        (r.bodyType !== 'none' ? bodyHtml(r) : '') +
        examplesHtml(r) +
        '</section>',
    );
  };

  if (p.rootRow) {
    folder(p.rootRow, 0, true);
  } else {
    body.push(`<h1>${esc(p.rootName)}</h1>`);
    for (const r of p.requestsIn(null)) request(r);
    for (const c of p.childrenOf(null)) folder(c, 1, false);
  }

  return (
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light dark"><title>${esc(p.rootName)}</title><style>${CSS}</style></head>` +
    `<body><div class="wrap"><nav><ul>${toc.join('')}</ul></nav><main>${body.join('')}</main></div></body></html>`
  );
}
