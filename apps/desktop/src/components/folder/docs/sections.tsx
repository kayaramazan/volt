import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { collectInheritedHeaders, resolveEffectiveAuth, type InheritScope } from '@volt/shared';

import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { VAR_REGEX } from '@/lib/variables';
import { cn, methodColorClass, statusColorClass } from '@/lib/util';
import { collectColChain, resolveLocally } from '@/components/request/RequestEditor';
import { LANGUAGES, generate, type Language } from '@/lib/codegen';
import { readExample } from '@/lib/docs/example';
import {
  displayHeaderValue,
  prepareSnippetInputs,
  toGenRequest,
  looksSecretName,
  type SnippetEnv,
  type VariableMode,
} from '@/lib/docs/snippet';
import type { DocsFolderNode, DocsRequestNode } from '@/lib/docs/model';
import { DescriptionBlock } from './DescriptionBlock';

// ─── loose row shapes (the IPC rows carry more fields than the docs need) ───
export interface Kv { key: string; value: string; enabled?: boolean; description?: string; secret?: boolean }
export interface FolderRow extends InheritScope {
  id: string;
  parentId: string | null;
  name: string;
  description?: string | null;
  variables?: Kv[];
  headers?: Kv[];
}
export interface RequestRow {
  id: string;
  collectionId: string | null;
  name: string;
  method: string;
  url: string;
  description?: string | null;
  headers?: Kv[];
  queryParams?: Kv[];
  pathVariables?: Kv[];
  body?: { type?: string; [k: string]: unknown };
  bodyType?: string;
  auth?: unknown;
  examples?: Array<{ id?: unknown; name?: unknown; response?: unknown }>;
}

export interface DocsEnv {
  collections: FolderRow[];
  env: SnippetEnv | null;
  mode: VariableMode;
  lang: Language;
  setLang: (l: Language) => void;
  inlineSnippet: boolean;
  canEdit: (folderId: string | null) => boolean;
  saveFolderDescription: (id: string, description: string) => Promise<unknown>;
  saveRequestDescription: (id: string, description: string) => Promise<unknown>;
  openRequest: (id: string) => void;
  select: (id: string) => void;
}

const MONO = 'font-mono text-[12px]';

export function MethodBadge({ method }: { method: string }) {
  return (
    <span className={cn('inline-block min-w-[2.6rem] font-mono text-[10px] font-semibold', methodColorClass(method))}>
      {method.length > 6 ? method.slice(0, 6) : method}
    </span>
  );
}

/** URL with `{{var}}` tokens highlighted. */
export function UrlLine({ url }: { url: string }) {
  const parts = useMemo(() => {
    const out: Array<{ t: string; v: boolean }> = [];
    let last = 0;
    for (const m of url.matchAll(new RegExp(VAR_REGEX.source, 'g'))) {
      if (m.index! > last) out.push({ t: url.slice(last, m.index), v: false });
      out.push({ t: m[0], v: true });
      last = m.index! + m[0].length;
    }
    if (last < url.length) out.push({ t: url.slice(last), v: false });
    return out;
  }, [url]);
  return (
    <div className={cn(MONO, 'break-all rounded-md bg-bg-elevated px-2.5 py-1.5 text-text')}>
      {parts.map((p, i) => (p.v ? <span key={i} className="text-accent">{p.t}</span> : <span key={i}>{p.t}</span>))}
    </div>
  );
}

function SubHead({ children }: { children: ReactNode }) {
  return <h4 className="mb-1 mt-4 text-[10px] font-semibold uppercase tracking-wide text-text-muted">{children}</h4>;
}

function KvTable({ rows, mask }: { rows: Array<Kv & { from?: string }>; mask?: boolean }) {
  const list = rows.filter((r) => r.enabled !== false && r.key);
  if (list.length === 0) return null;
  const hasDesc = list.some((r) => r.description || r.from);
  return (
    <table className="w-full table-fixed border-collapse text-xs">
      <thead>
        <tr className="text-left text-text-muted">
          <th className="w-1/4 border border-border px-2 py-1 font-medium">Key</th>
          <th className="w-2/5 border border-border px-2 py-1 font-medium">Value</th>
          {hasDesc && <th className="border border-border px-2 py-1 font-medium">Description</th>}
        </tr>
      </thead>
      <tbody>
        {list.map((r, i) => (
          <tr key={i} className="align-top">
            <td className={cn(MONO, 'break-all border border-border px-2 py-1')}>{r.key}</td>
            <td className={cn(MONO, 'break-all border border-border px-2 py-1')}>
              {mask ? displayHeaderValue(r.key, r.value) : r.value}
            </td>
            {hasDesc && (
              <td className="border border-border px-2 py-1 text-text-muted">
                {r.description}
                {r.from && <span className="italic"> inherited from {r.from}</span>}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const AUTH_NAMES: Record<string, string> = {
  none: 'No auth', bearer: 'Bearer token', basic: 'Basic auth', apiKey: 'API key', oauth2: 'OAuth 2.0',
};
function AuthLine({ type, source }: { type: string; source: string | null }) {
  return (
    <p className="text-xs text-text-muted">
      <span className="font-medium text-text">Authorization:</span> {AUTH_NAMES[type] ?? type}
      {source && <span> (inherited from {source})</span>}
    </p>
  );
}

// ─── folder section ────────────────────────────────────────────────

export const FolderSection = memo(function FolderSection({
  node,
  folder,
  counts,
  env,
}: {
  node: DocsFolderNode;
  folder: FolderRow | undefined;
  counts: { requests: number; folders: number };
  env: DocsEnv;
}) {
  const above = useMemo(
    () => (folder?.parentId ? (collectColChain(folder.parentId, env.collections) as FolderRow[]) : []),
    [folder?.parentId, env.collections],
  );
  const auth = useMemo(() => {
    if (!folder) return { type: 'none', source: null as string | null };
    const own = resolveEffectiveAuth(folder.auth, [folder, ...above]);
    return { type: own.auth.type, source: own.source && own.source.id !== folder.id ? (own.source.name ?? null) : null };
  }, [folder, above]);
  const inherited = useMemo(() => collectInheritedHeaders(above), [above]);
  if (!folder) return null;
  const vars = (folder.variables ?? []).filter((v) => v.enabled !== false && v.key);
  const Tag = node.isRoot ? 'h2' : 'h3';
  return (
    <div className="pb-2">
      <Tag className={cn('font-semibold text-text', node.isRoot ? 'text-xl' : 'border-b border-border pb-1 text-base')}>
        {node.name}
      </Tag>
      <p className="mt-0.5 text-xs text-text-muted">
        {counts.requests} {counts.requests === 1 ? 'request' : 'requests'}
        {node.isRoot && <> · {counts.folders} {counts.folders === 1 ? 'sub-folder' : 'sub-folders'}</>}
      </p>
      <DescriptionBlock
        value={node.description}
        canEdit={env.canEdit(node.id)}
        onSave={(d) => env.saveFolderDescription(node.id, d)}
        emptyText={node.isRoot ? 'No documentation for this folder yet.' : 'No description yet.'}
        label="folder description"
      />
      {node.isRoot && (
        <>
          <AuthLine type={auth.type} source={auth.source} />
          {((folder.headers ?? []).some((h) => h.enabled !== false && h.key) || inherited.length > 0) && (
            <>
              <SubHead>Headers</SubHead>
              <KvTable
                mask
                rows={[
                  ...inherited.map((h) => ({ key: h.key, value: h.value, from: h.source.name })),
                  ...(folder.headers ?? []),
                ]}
              />
            </>
          )}
          {vars.length > 0 && (
            <>
              <SubHead>Variables</SubHead>
              <div className="flex flex-wrap gap-1.5">
                {vars.map((v, i) => (
                  <span key={i} className={cn(MONO, 'rounded border border-border bg-bg-elevated px-1.5 py-0.5')}>
                    {v.key}
                    {(v.secret || looksSecretName(v.key)) && <span className="ml-1 text-[10px] text-warning">secret</span>}
                  </span>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
});

// ─── request section ───────────────────────────────────────────────

function BodyView({ req }: { req: RequestRow }) {
  const b = req.body ?? {};
  const type = b.type ?? req.bodyType ?? 'none';
  const base = (p: unknown) => String(p ?? '').split(/[\\/]/).pop() ?? '';
  switch (type) {
    case 'raw':
      return (
        <>
          <SubHead>Body · {String(b.language ?? 'text')}</SubHead>
          <pre className={cn(MONO, 'overflow-auto whitespace-pre-wrap break-words rounded-md bg-bg-elevated p-2.5 text-text')}>
            {String(b.content ?? '')}
          </pre>
        </>
      );
    case 'urlencoded':
    case 'form': {
      const fields = ((b.fields as Array<Kv & { kind?: string }>) ?? []).map((f) => ({
        ...f,
        value: f.kind === 'file' ? base(f.value) : f.value,
      }));
      return (
        <>
          <SubHead>Body · {type === 'form' ? 'form-data' : 'x-www-form-urlencoded'}</SubHead>
          <KvTable rows={fields} mask />
        </>
      );
    }
    case 'graphql':
      return (
        <>
          <SubHead>Body · GraphQL</SubHead>
          <pre className={cn(MONO, 'overflow-auto whitespace-pre-wrap rounded-md bg-bg-elevated p-2.5 text-text')}>{String(b.query ?? '')}</pre>
          {String(b.variables ?? '').trim() && (
            <>
              <SubHead>Variables</SubHead>
              <pre className={cn(MONO, 'overflow-auto whitespace-pre-wrap rounded-md bg-bg-elevated p-2.5 text-text')}>{String(b.variables)}</pre>
            </>
          )}
        </>
      );
    case 'binary':
      return (
        <>
          <SubHead>Body</SubHead>
          <p className="text-xs text-text-muted">Binary file: {base(b.filePath) || 'none selected'}</p>
        </>
      );
    default:
      return null;
  }
}

function Examples({ examples }: { examples: NonNullable<RequestRow['examples']> }) {
  const [idx, setIdx] = useState(0);
  const views = useMemo(() => examples.map(readExample), [examples]);
  const v = views[Math.min(idx, views.length - 1)];
  if (!v) return null;
  return (
    <>
      <SubHead>Examples</SubHead>
      {views.length > 1 && (
        <Select
          value={String(Math.min(idx, views.length - 1))}
          onChange={(e) => setIdx(Number(e.target.value))}
          options={views.map((x, i) => ({ value: String(i), label: x.name }))}
          className="mb-2 w-60 text-xs"
          aria-label="Example"
        />
      )}
      <div className="rounded-md border border-border">
        <div className="flex items-center gap-3 border-b border-border px-2.5 py-1 text-xs">
          <span className="font-medium text-text">{v.name}</span>
          {v.status != null && <span className={cn('font-mono', statusColorClass(v.status))}>{v.status}</span>}
          {v.durationMs != null && <span className="text-text-muted">{v.durationMs} ms</span>}
          {v.error && <span className="text-error">{v.error}</span>}
        </div>
        {v.headers.length > 0 && (
          <div className="p-2">
            <KvTable rows={v.headers.map(([key, value]) => ({ key, value }))} />
          </div>
        )}
        {v.body && (
          <pre className={cn(MONO, 'max-h-96 overflow-auto whitespace-pre-wrap break-words p-2.5 text-text')}>{v.body}</pre>
        )}
        {!v.body && !v.error && v.status == null && <p className="p-2.5 text-xs text-text-muted">No response captured.</p>}
      </div>
    </>
  );
}

/** Snippet for one request; only computed while mounted (selected request / expanded section). */
export function useSnippet(req: RequestRow | undefined, env: DocsEnv): string {
  return useMemo(() => {
    if (!req) return '';
    try {
      const chain = req.collectionId ? (collectColChain(req.collectionId, env.collections) as FolderRow[]) : [];
      const prep = prepareSnippetInputs(
        {
          method: req.method,
          url: req.url,
          headers: req.headers ?? [],
          queryParams: req.queryParams ?? [],
          pathVariables: req.pathVariables ?? [],
          bodyType: req.body?.type ?? req.bodyType ?? 'none',
          body: req.body ?? { type: 'none' },
          auth: req.auth,
        },
        env.env,
        chain as never,
        env.mode,
      );
      const { resolved } = resolveLocally(prep.draft as never, prep.env, prep.chain, {}, { maskSecrets: true });
      return generate(env.lang, toGenRequest(resolved));
    } catch (e) {
      return `// Could not generate a snippet: ${(e as Error).message}`;
    }
  }, [req, env.collections, env.env, env.mode, env.lang]);
}

export function SnippetPanel({ req, env, compact }: { req: RequestRow | undefined; env: DocsEnv; compact?: boolean }) {
  const code = useSnippet(req, env);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1200);
    } catch { /* clipboard denied */ }
  }
  return (
    <div className={cn('flex min-h-0 flex-col rounded-md border border-border bg-bg', compact ? 'mt-2' : 'h-full')}>
      <div className="flex items-center justify-between gap-2 border-b border-border px-2 py-1.5">
        <Select
          value={env.lang}
          onChange={(e) => env.setLang(e.target.value as Language)}
          options={LANGUAGES.map((l) => ({ value: l.id, label: l.label }))}
          className="w-44 text-xs"
          variant="ghost"
          aria-label="Language"
        />
        <Button size="sm" variant="ghost" onClick={copy} disabled={!code}>
          {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      {req ? (
        <pre className={cn(MONO, 'min-h-0 flex-1 overflow-auto whitespace-pre p-2.5 text-text', compact && 'max-h-72')}>{code}</pre>
      ) : (
        <p className="p-3 text-xs text-text-muted">Select a request to see a code snippet.</p>
      )}
    </div>
  );
}

export const RequestSection = memo(function RequestSection({
  node,
  req,
  env,
}: {
  node: DocsRequestNode;
  req: RequestRow | undefined;
  env: DocsEnv;
}) {
  const [showSnippet, setShowSnippet] = useState(false);
  const chain = useMemo(
    () => (req?.collectionId ? (collectColChain(req.collectionId, env.collections) as FolderRow[]) : []),
    [req?.collectionId, env.collections],
  );
  const auth = useMemo(() => {
    const r = resolveEffectiveAuth(req?.auth, chain);
    return { type: r.auth.type, source: r.source?.name ?? null };
  }, [req?.auth, chain]);
  const inherited = useMemo(() => collectInheritedHeaders(chain), [chain]);
  if (!req) return null;
  const own = new Set((req.headers ?? []).filter((h) => h.enabled !== false && h.key).map((h) => h.key.toLowerCase()));
  const headers: Array<Kv & { from?: string }> = [
    ...inherited.filter((h) => !own.has(h.key.toLowerCase())).map((h) => ({ key: h.key, value: h.value, from: h.source.name })),
    ...(req.headers ?? []),
  ];
  return (
    <div className="pb-4" onClick={() => env.select(node.id)}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex min-w-0 items-baseline gap-2 text-base font-semibold text-text">
          <MethodBadge method={node.method} />
          <span className="truncate">{node.name}</span>
        </h3>
        <Button size="sm" variant="outline" onClick={() => env.openRequest(node.id)}>
          Open request
        </Button>
      </div>
      <div className="mt-2"><UrlLine url={node.url} /></div>
      <DescriptionBlock
        value={node.description}
        canEdit={env.canEdit(req.collectionId)}
        onSave={(d) => env.saveRequestDescription(node.id, d)}
        label="request description"
      />
      <AuthLine type={auth.type} source={auth.source} />
      {headers.some((h) => h.enabled !== false && h.key) && (<><SubHead>Headers</SubHead><KvTable rows={headers} mask /></>)}
      {(req.queryParams ?? []).some((q) => q.enabled !== false && q.key) && (<><SubHead>Query params</SubHead><KvTable rows={req.queryParams ?? []} /></>)}
      {(req.pathVariables ?? []).some((q) => q.enabled !== false && q.key) && (<><SubHead>Path variables</SubHead><KvTable rows={req.pathVariables ?? []} /></>)}
      <BodyView req={req} />
      {req.examples && req.examples.length > 0 && <Examples examples={req.examples} />}
      {env.inlineSnippet && (
        <div className="mt-3">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); setShowSnippet((s) => !s); }}
            className="text-xs text-text-muted hover:text-text"
          >
            {showSnippet ? 'Hide code snippet' : 'Show code snippet'}
          </button>
          {showSnippet && <SnippetPanel req={req} env={env} compact />}
        </div>
      )}
    </div>
  );
});
