import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ChevronDown, ChevronRight, Download, Search } from 'lucide-react';

import {
  useActiveEnv,
  useCollections,
  useEnvironments,
  useRequests,
  useUpdateCollection,
  useUpdateRequest,
} from '@/hooks/useData';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { useFolderLocks } from '@/hooks/useFolderLocks';
import { LANGUAGES, type Language } from '@/lib/codegen';
import { buildDocsModel, filterDocsNodes, folderChainIds, type DocsNode } from '@/lib/docs/model';
import type { SnippetEnv, VariableMode } from '@/lib/docs/snippet';
import { voltApi } from '@/lib/volt-api';
import { cn } from '@/lib/util';
import { useSelection } from '@/stores/selection';
import { toast } from '@/stores/toasts';
import {
  FolderSection,
  MethodBadge,
  RequestSection,
  SnippetPanel,
  type DocsEnv,
  type FolderRow,
  type RequestRow,
} from './docs/sections';

const LANG_KEY = 'volt:docs-lang';
/** Below this width the snippet moves into each request section and the right column hides. */
const WIDE_PX = 1100;
/** Below this width the table of contents hides too. */
const MID_PX = 760;

function readLang(): Language {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v && LANGUAGES.some((l) => l.id === v)) return v as Language;
  } catch { /* storage unavailable */ }
  return 'curl';
}

/** Renders a block once it nears the viewport (or is forced); `content-visibility` keeps off-screen work down. */
function LazyBlock({ id, force, children }: { id: string; force: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (seen || force || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: '900px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen, force]);
  return (
    <div
      ref={ref}
      data-doc-id={id}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 320px' }}
      className={cn('border-b border-border/60 py-3', !(seen || force) && 'min-h-[320px]')}
    >
      {seen || force ? children : null}
    </div>
  );
}

export default function FolderDocs({
  workspaceId,
  collectionId,
  focusRequestId,
  focusNonce,
}: {
  workspaceId: string;
  collectionId: string;
  focusRequestId?: string | null;
  focusNonce?: number;
}) {
  const { data: collectionsData } = useCollections(workspaceId);
  const { data: requestsData } = useRequests(workspaceId);
  const { data: environments } = useEnvironments(workspaceId);
  const { data: activeEnv } = useActiveEnv(workspaceId);
  const updateCollection = useUpdateCollection();
  const updateRequest = useUpdateRequest();
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const folderLocks = useFolderLocks(workspaceId);

  const collections = useMemo(() => (collectionsData ?? []) as unknown as FolderRow[], [collectionsData]);
  const requestMap = useMemo(
    () => new Map(((requestsData ?? []) as unknown as RequestRow[]).map((r) => [r.id, r])),
    [requestsData],
  );
  const folderMap = useMemo(() => new Map(collections.map((c) => [c.id, c])), [collections]);

  const model = useMemo(
    () =>
      buildDocsModel(
        collections as never,
        Array.from(requestMap.values()) as never,
        collectionId,
      ),
    [collections, requestMap, collectionId],
  );
  const counts = useMemo(() => {
    const m = new Map<string, { requests: number; folders: number }>();
    for (const n of model.nodes) {
      if (n.kind === 'folder') m.set(n.id, { requests: 0, folders: 0 });
    }
    for (const n of model.nodes) {
      if (n.kind === 'request') m.get(n.folderId)!.requests++;
    }
    const root = m.get(collectionId);
    if (root) {
      root.requests = model.requestCount;
      root.folders = model.folderCount;
    }
    return m;
  }, [model, collectionId]);

  // ─── toolbar state ────────────────────────────────────────────
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [mode, setMode] = useState<VariableMode>('as-written');
  const [lang, setLangState] = useState<Language>(readLang);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const setLang = useCallback((l: Language) => {
    setLangState(l);
    try { localStorage.setItem(LANG_KEY, l); } catch { /* storage unavailable */ }
  }, []);

  const nodes = useMemo(() => filterDocsNodes(model.nodes, deferredQuery), [model.nodes, deferredQuery]);

  // ─── layout width ─────────────────────────────────────────────
  const rootRef = useRef<HTMLDivElement>(null);
  const [bucket, setBucket] = useState<'wide' | 'mid' | 'narrow'>('wide');
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const apply = (w: number) => {
      const b = w >= WIDE_PX ? 'wide' : w >= MID_PX ? 'mid' : 'narrow';
      setBucket((cur) => (cur === b ? cur : b));
    };
    apply(el.clientWidth);
    const ro = new ResizeObserver((entries) => apply(entries[0]?.contentRect.width ?? el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ─── selection, scroll-to, scroll-spy ─────────────────────────
  const scrollRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [forcedId, setForcedId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const nodeById = useMemo(() => new Map(model.nodes.map((n) => [n.id, n])), [model.nodes]);

  const scrollToNode = useCallback((id: string) => {
    const el = scrollRef.current?.querySelector(`[data-doc-id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: 'start' });
  }, []);

  const goTo = useCallback(
    (id: string) => {
      setForcedId(id);
      setActiveId(id);
      if (nodeById.get(id)?.kind === 'request') setSelectedId(id);
      requestAnimationFrame(() => scrollToNode(id));
    },
    [nodeById, scrollToNode],
  );
  // The forced block renders synchronously on the next commit; re-align after layout.
  useLayoutEffect(() => {
    if (forcedId) scrollToNode(forcedId);
  }, [forcedId, scrollToNode]);

  // Scroll-spy: one observer over the section wrappers; the first one in the band wins.
  const orderKey = useMemo(() => nodes.map((n) => n.id).join('|'), [nodes]);
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const visible = new Set<string>();
    const order = new Map(nodes.map((n, i) => [n.id, i]));
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.docId!;
          if (e.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        let best: string | null = null;
        for (const id of visible) {
          if (best === null || (order.get(id) ?? 0) < (order.get(best) ?? 0)) best = id;
        }
        if (!best) return;
        setActiveId((cur) => (cur === best ? cur : best));
        if (nodeById.get(best)?.kind === 'request') setSelectedId((cur) => (cur === best ? cur : best));
      },
      { root, rootMargin: '0px 0px -70% 0px' },
    );
    root.querySelectorAll('[data-doc-id]').forEach((el) => io.observe(el));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey, nodeById]);

  // Parent asks to focus a request (clicking a request while the folder tab is open).
  const handledNonce = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!focusRequestId || handledNonce.current === focusNonce) return;
    if (!nodeById.has(focusRequestId)) return; // data not loaded yet: re-runs when the model changes
    handledNonce.current = focusNonce;
    setQuery('');
    goTo(focusRequestId);
  }, [focusRequestId, focusNonce, nodeById, goTo]);

  // ─── editing rights ───────────────────────────────────────────
  const canEdit = useCallback(
    (folderId: string | null) => {
      if (readOnly) return false;
      if (!folderId) return true;
      return !folderChainIds(collections, folderId).some((id) => folderLocks.has(id));
    },
    [readOnly, collections, folderLocks],
  );

  const env: DocsEnv = useMemo(() => {
    const active = ((environments ?? []) as unknown as SnippetEnv[]).find(
      (e) => e.id === (activeEnv as { environmentId?: string | null } | undefined)?.environmentId,
    );
    return {
      collections,
      env: active ?? null,
      mode,
      lang,
      setLang,
      inlineSnippet: bucket !== 'wide',
      canEdit,
      saveFolderDescription: (id, description) => updateCollection.mutateAsync({ id, description } as never),
      saveRequestDescription: (id, description) => updateRequest.mutateAsync({ id, description }),
      openRequest: (id) => useSelection.getState().selectRequest(id),
      select: (id) => setSelectedId((cur) => (cur === id ? cur : id)),
    };
  }, [collections, environments, activeEnv, mode, lang, setLang, bucket, canEdit, updateCollection, updateRequest]);

  // ─── export ───────────────────────────────────────────────────
  async function runExport(format: 'markdown' | 'html') {
    setExportOpen(false);
    setExporting(true);
    try {
      const r = (await voltApi['collection:export']({ workspaceId, collectionId, format })) as {
        success: boolean;
        path?: string;
        cancelled?: boolean;
        errorMessage?: string;
      };
      if (r.cancelled) return;
      if (!r.success) toast.error('Export failed', r.errorMessage);
      else toast.success(`Exported ${format === 'html' ? 'HTML' : 'Markdown'} docs`, r.path);
    } catch (err) {
      toast.error('Export failed', err);
    } finally {
      setExporting(false);
    }
  }

  // ─── render ───────────────────────────────────────────────────
  const root = folderMap.get(collectionId);
  if (!root) {
    return <div ref={rootRef} className="p-6 text-xs text-text-muted">Folder not found.</div>;
  }

  // Until a request is clicked or scrolled to, the code panel shows the first one listed.
  const firstRequestId = nodes.find((n) => n.kind === 'request')?.id ?? null;
  const selectedRequest = requestMap.get(selectedId ?? firstRequestId ?? '');

  // TOC rows, honouring collapsed folders (nodes are depth-first, so skip deeper ones).
  const tocRows: DocsNode[] = [];
  let skipBelow = -1;
  for (const n of nodes) {
    if (skipBelow >= 0 && n.depth > skipBelow) continue;
    skipBelow = -1;
    tocRows.push(n);
    if (n.kind === 'folder' && collapsed.has(n.id) && !deferredQuery.trim()) skipBelow = n.depth;
  }

  return (
    <div ref={rootRef} className="flex h-full min-h-0 w-full flex-col bg-bg">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
        <div className="relative max-w-xs flex-1">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, URL or description"
            aria-label="Filter docs"
            className="h-7 w-full rounded-md border border-border bg-bg pl-7 pr-2 text-xs text-text placeholder:text-text-muted focus:border-accent focus:outline-none"
          />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center rounded-md border border-border text-xs" role="group" aria-label="Variables">
            <span className="px-2 text-text-muted">Variables</span>
            {(['as-written', 'resolved'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  'h-7 px-2 text-text-muted hover:text-text',
                  mode === m && 'bg-bg-elevated font-medium text-text',
                )}
              >
                {m === 'as-written' ? 'As written' : 'Resolved'}
              </button>
            ))}
          </div>
          <div className="relative">
            <button
              type="button"
              disabled={exporting}
              onClick={() => setExportOpen((o) => !o)}
              className="flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-text hover:bg-bg-elevated disabled:opacity-50"
            >
              <Download size={12} /> Export <ChevronDown size={11} />
            </button>
            {exportOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setExportOpen(false)} />
                <div className="absolute right-0 z-20 mt-1 w-40 rounded-md border border-border bg-bg-elevated p-1 text-xs shadow-lg">
                  <button type="button" onClick={() => runExport('markdown')} className="block w-full rounded px-2 py-1.5 text-left hover:bg-border">
                    Markdown (.md)
                  </button>
                  <button type="button" onClick={() => runExport('html')} className="block w-full rounded px-2 py-1.5 text-left hover:bg-border">
                    HTML (.html)
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Table of contents */}
        {bucket !== 'narrow' && (
          <nav aria-label="Table of contents" className="w-64 shrink-0 overflow-y-auto border-r border-border py-2 text-xs">
            {tocRows.map((n) => {
              const isFolder = n.kind === 'folder';
              const isCollapsed = isFolder && collapsed.has(n.id);
              return (
                <div
                  key={n.id}
                  className={cn(
                    'flex items-center gap-1 pr-2 hover:bg-bg-elevated',
                    activeId === n.id && 'bg-bg-elevated text-text',
                    isFolder ? 'font-medium text-text' : 'text-text-muted',
                  )}
                  style={{ paddingLeft: 8 + n.depth * 10 }}
                >
                  {isFolder && !n.isRoot ? (
                    <button
                      type="button"
                      aria-label={isCollapsed ? 'Expand' : 'Collapse'}
                      onClick={() =>
                        setCollapsed((s) => {
                          const next = new Set(s);
                          if (next.has(n.id)) next.delete(n.id);
                          else next.add(n.id);
                          return next;
                        })
                      }
                      className="shrink-0 text-text-muted"
                    >
                      {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                    </button>
                  ) : (
                    <span className="w-[11px] shrink-0" />
                  )}
                  <button type="button" onClick={() => goTo(n.id)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left">
                    {n.kind === 'request' && <MethodBadge method={n.method} />}
                    <span className="truncate">{n.name}</span>
                  </button>
                </div>
              );
            })}
            {nodes.length === 0 && <p className="px-3 py-2 text-text-muted">No matches.</p>}
          </nav>
        )}

        {/* Content */}
        <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto px-6 py-3">
          {nodes.length === 0 && <p className="py-8 text-center text-xs text-text-muted">Nothing matches “{deferredQuery}”.</p>}
          {model.truncated && !deferredQuery && (
            <p className="mb-2 text-xs text-warning">Very deep sub-folders are not shown here.</p>
          )}
          {nodes.map((n) => (
            <LazyBlock key={n.id} id={n.id} force={forcedId === n.id || n.id === collectionId}>
              {n.kind === 'folder' ? (
                <FolderSection node={n} folder={folderMap.get(n.id)} counts={counts.get(n.id) ?? { requests: 0, folders: 0 }} env={env} />
              ) : (
                <RequestSection node={n} req={requestMap.get(n.id)} env={env} />
              )}
            </LazyBlock>
          ))}
        </div>

        {/* Code panel (wide only) */}
        {bucket === 'wide' && (
          <aside aria-label="Code snippet" className="flex w-[380px] shrink-0 flex-col border-l border-border p-3">
            <p className="mb-2 truncate text-xs text-text-muted">
              {selectedRequest ? `Code · ${selectedRequest.name}` : 'Code'}
            </p>
            <div className="min-h-0 flex-1">
              <SnippetPanel req={selectedRequest} env={env} />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
