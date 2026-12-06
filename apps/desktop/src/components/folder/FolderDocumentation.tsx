// Documentation section of the folder tab: a full-page markdown editor for the
// folder's description or for any sub-folder / request in its subtree, with
// Write | Preview tabs. Overview's "Edit" buttons land here on the right
// document (selection store: folderDocTargets).

import { lazy, Suspense, useMemo, useState } from 'react';
import { Eye, Lock, Pencil } from 'lucide-react';
import { renderDocsMarkdown } from '@volt/shared/docs-markdown';

import { Button } from '@/components/ui/Button';
import { useRequests, useUpdateCollection, useUpdateRequest } from '@/hooks/useData';
import { cn } from '@/lib/util';
import { usePanelDrafts } from '@/stores/panelDrafts';
import { useSelection } from '@/stores/selection';
import type { FolderRow } from './FolderSections';
import type { RequestRow } from './docs/sections';
import { useSectionDraft } from './useSectionDraft';

const MarkdownEditor = lazy(() => import('./docs/MarkdownEditor'));

type Target = { id: string; kind: 'folder' | 'request'; label: string; depth: number; collectionId: string };

/** The folder, its sub-folders and every request below it, in tree order. */
function useTargets(workspaceId: string, root: FolderRow, collections: FolderRow[]) {
  const { data: requestsData } = useRequests(workspaceId);
  return useMemo(() => {
    const requests = (requestsData ?? []) as unknown as RequestRow[];
    const out: Target[] = [];
    const walk = (folder: FolderRow, depth: number) => {
      out.push({ id: folder.id, kind: 'folder', label: folder.name, depth, collectionId: folder.id });
      for (const r of requests.filter((x) => x.collectionId === folder.id)) {
        out.push({ id: r.id, kind: 'request', label: `${r.method} ${r.name}`, depth: depth + 1, collectionId: folder.id });
      }
      for (const c of collections.filter((x) => x.parentId === folder.id)) walk(c, depth + 1);
    };
    walk(root, 0);
    const descriptions = new Map<string, string>();
    for (const c of collections) descriptions.set(c.id, c.description ?? '');
    for (const r of requests) descriptions.set(r.id, r.description ?? '');
    return { targets: out, descriptions };
  }, [requestsData, root, collections]);
}

export default function FolderDocumentation({
  workspaceId,
  tabKey,
  collection,
  collections,
  workspaceReadOnly,
  folderLocks,
  readOnlyText,
}: {
  workspaceId: string;
  tabKey: string;
  collection: FolderRow;
  collections: FolderRow[];
  workspaceReadOnly: boolean;
  folderLocks: ReadonlySet<string>;
  readOnlyText: string | null;
}) {
  const { targets, descriptions } = useTargets(workspaceId, collection, collections);
  const wanted = useSelection((s) => s.folderDocTargets[collection.id]) ?? collection.id;
  const target = targets.find((t) => t.id === wanted) ?? targets[0]!;
  const panelDirty = usePanelDrafts((s) => s.dirty);
  const readOnly = workspaceReadOnly || folderLocks.has(target.collectionId);

  return (
    <DocEditor
      // One draft per document: switching documents stashes the old draft.
      key={target.id}
      tabKey={tabKey}
      target={target}
      targets={targets}
      saved={descriptions.get(target.id)}
      readOnly={readOnly}
      readOnlyText={readOnlyText}
      isDirty={(id) => `${tabKey}#docs:${id}` in panelDirty}
      onPick={(id) => useSelection.getState().openFolderDocs(collection.id, id)}
    />
  );
}

function DocEditor({
  tabKey,
  target,
  targets,
  saved,
  readOnly,
  readOnlyText,
  isDirty,
  onPick,
}: {
  tabKey: string;
  target: Target;
  targets: Target[];
  saved: string | undefined;
  readOnly: boolean;
  readOnlyText: string | null;
  isDirty: (id: string) => boolean;
  onPick: (id: string) => void;
}) {
  const updateCollection = useUpdateCollection();
  const updateRequest = useUpdateRequest();
  const { draft, setDraft, dirty, reset } = useSectionDraft<string>(
    tabKey,
    `docs:${target.id}`,
    saved,
    (a, b) => a === b,
    readOnly,
  );
  const [mode, setMode] = useState<'write' | 'preview'>(readOnly ? 'preview' : 'write');
  const shownMode = readOnly ? 'preview' : mode;
  const saving = updateCollection.isPending || updateRequest.isPending;
  const text = draft ?? '';
  const html = useMemo(() => (shownMode === 'preview' && text ? renderDocsMarkdown(text) : ''), [shownMode, text]);

  async function save() {
    if (readOnly || !dirty || saving) return;
    if (target.kind === 'folder') await updateCollection.mutateAsync({ id: target.id, description: text } as never);
    else await updateRequest.mutateAsync({ id: target.id, description: text });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Toolbar: document picker, Write | Preview, Save/Discard. */}
      <div className="flex h-10 flex-shrink-0 items-center gap-3 border-b border-border px-4">
        <select
          aria-label="Document"
          value={target.id}
          onChange={(e) => onPick(e.target.value)}
          className="h-7 max-w-[280px] rounded border border-border bg-bg-elevated px-2 text-13 text-text"
        >
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {'  '.repeat(t.depth)}
              {t.kind === 'folder' ? '📁 ' : ''}
              {t.label}
              {isDirty(t.id) ? ' •' : ''}
            </option>
          ))}
        </select>

        {!readOnly && (
          <div role="tablist" aria-label="Documentation view" className="flex h-7 items-center rounded border border-border p-0.5">
            {(['write', 'preview'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={shownMode === m}
                onClick={() => setMode(m)}
                className={cn(
                  'flex h-full items-center gap-1 rounded px-2.5 text-xs text-text-muted hover:text-text',
                  shownMode === m && 'bg-bg-elevated text-text',
                )}
              >
                {m === 'write' ? <Pencil size={11} aria-hidden /> : <Eye size={11} aria-hidden />}
                {m === 'write' ? 'Write' : 'Preview'}
              </button>
            ))}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          {readOnly ? (
            <span className="flex items-center gap-1 text-xs text-text-muted">
              <Lock size={11} />
              {readOnlyText}
            </span>
          ) : (
            <>
              {dirty && (
                <Button variant="ghost" size="sm" onClick={reset} disabled={saving}>
                  Discard
                </Button>
              )}
              <Button variant="primary" size="sm" onClick={() => void save()} disabled={!dirty || saving}>
                {dirty ? 'Save' : 'Saved'}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Body. */}
      <div className="min-h-0 flex-1">
        {draft === undefined ? (
          <p className="p-4 text-xs text-text-muted">Loading…</p>
        ) : shownMode === 'write' ? (
          <div className="mx-auto h-full w-full max-w-4xl px-4 py-3">
            <Suspense fallback={<p className="text-xs text-text-muted">Loading editor…</p>}>
              <MarkdownEditor
                fill
                value={text}
                onChange={setDraft}
                onSave={() => void save()}
                placeholder="Write documentation in Markdown — headings, lists, tables, code blocks…"
              />
            </Suspense>
          </div>
        ) : (
          <div className="h-full overflow-auto">
            <div className="mx-auto w-full max-w-3xl px-6 py-6">
              {html ? (
                <div className="prose-volt text-sm text-text" dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <p className="text-xs italic text-text-muted">No documentation yet.</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
