import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { renderDocsMarkdown } from '@volt/shared/docs-markdown';
import { Eye, FileText, SplitSquareHorizontal } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { useCollections, useUpdateCollection, useWorkspaces } from '@/hooks/useData';
import { useMe } from '@/components/history/LastEdited';
import { useWorkspaceRole } from '@/hooks/useCollab';
import { useFolderLocks } from '@/hooks/useFolderLocks';
import { useReadOnlyCause } from '@/hooks/useReadOnly';
import { isTeamWorkspace } from '@/lib/auth-shared-secrets';
import { findWorkspace } from '@/lib/plan';
import { showPublicSection } from '@/lib/public-docs';
import { selectShare, useShare } from '@/stores/share';
import { useSelection } from '@/stores/selection';
import { useModals } from '@/stores/modals';
import { cn } from '@/lib/util';
import { useEffectiveTheme } from '@/stores/theme';
import { LastEditedLine } from '@/components/history/LastEdited';
import { FolderCollabBar } from '@/components/collab/CollabBar';
import type { EditMeta } from '@/lib/change-history';
import { FOLDER_READ_ONLY_HINT } from '@/lib/readonly';

// F6-04: the Public page section is a lazy chunk, fetched only when it is shown.
const PublicPageSection = lazy(() => import('@/components/modals/PublicPageSection'));

type ViewMode = 'edit' | 'split' | 'preview';

/**
 * Per-collection documentation editor. Markdown body, live preview, saves
 * through useUpdateCollection (so it syncs to the backend on cloud workspaces).
 */
export function CollectionDocsModal() {
  const editorTheme = useEffectiveTheme();
  const { current, close } = useModals();
  const isOpen = current.kind === 'collection-docs';
  const collectionId = current.kind === 'collection-docs' ? current.collectionId : null;
  const { workspaceId } = useSelection();
  const { data: collections } = useCollections(workspaceId);
  const update = useUpdateCollection();
  // F6-04: who may publish (signed in, `share` flags from the backend, personal
  // workspace or the team OWNER, a synced workspace).
  const { signedIn } = useMe();
  const { data: workspacesData } = useWorkspaces();
  const shareFlags = useShare(selectShare(workspaceId));
  const role = useWorkspaceRole(workspaceId);
  const wsRow = findWorkspace(workspacesData as never, workspaceId) as { localOnly?: boolean } | undefined;
  const showPublic = showPublicSection({
    signedIn,
    hasShareFlags: !!shareFlags,
    isTeamWorkspace: isTeamWorkspace(workspacesData, workspaceId),
    role,
    localOnly: wsRow?.localOnly,
  });
  const planReadOnly = useReadOnlyCause(workspaceId) === 'plan';
  // F6-02: a folder only some members can edit: its docs are read-only for the rest.
  const folderLocks = useFolderLocks(workspaceId);
  const folderLocked = !!collectionId && folderLocks.has(collectionId);

  const collection = useMemo(
    () => (collections ?? []).find((c) => c.id === collectionId),
    [collections, collectionId],
  );

  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<ViewMode>('split');

  // Seed the editor when the modal opens or targets a different collection.
  // Not keyed on the `collection` object: the collections list refetches on
  // every reorder / mock change / sync pull, and re-seeding would discard
  // the user's unsaved edits.
  const loaded = !!collection;
  useEffect(() => {
    if (!isOpen || !collection) return;
    setDraft((collection as { description?: string }).description ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, collectionId, loaded]);

  const dirty =
    (collection &&
      ((collection as { description?: string }).description ?? '') !== draft) ||
    false;

  async function save() {
    if (!collection) return;
    await update.mutateAsync({ id: collection.id, description: draft } as never);
    close();
  }

  // F6-00: the shared renderer escapes raw HTML and limits link/image schemes.
  const previewHtml = useMemo(() => renderDocsMarkdown(draft || '*No documentation yet.*'), [draft]);

  if (!isOpen) return null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      title={collection ? `Docs · ${collection.name}` : 'Documentation'}
      className="max-w-5xl"
    >
      {!collection ? (
        <p className="text-xs text-text-muted">Collection not found.</p>
      ) : (
        <div className="flex h-[32rem] flex-col">
          {/* F4-02: "Last edited by" in the folder settings header; opens the history panel. */}
          {workspaceId && (
            <div className="mb-1 flex items-center justify-between gap-2">
              <LastEditedLine
                meta={collection as EditMeta}
                workspaceId={workspaceId}
                table="collection"
                rowId={collection.id}
                name={collection.name}
              />
              {/* F5: teammates who have this folder open, and Comments. */}
              <FolderCollabBar workspaceId={workspaceId} collectionId={collection.id} name={collection.name} />
            </div>
          )}
          {showPublic && workspaceId && (
            <Suspense fallback={null}>
              <PublicPageSection
                workspaceId={workspaceId}
                collectionId={collection.id}
                publishAllowed={shareFlags?.publish === true}
                planReadOnly={planReadOnly}
              />
            </Suspense>
          )}
          {/* Mode toggle */}
          <div className="mb-2 flex items-center gap-1 self-end rounded-md border border-border bg-bg-elevated p-0.5 text-xs">
            <ModeButton current={mode} value="edit" onClick={setMode}>
              <FileText size={12} />
              Edit
            </ModeButton>
            <ModeButton current={mode} value="split" onClick={setMode}>
              <SplitSquareHorizontal size={12} />
              Split
            </ModeButton>
            <ModeButton current={mode} value="preview" onClick={setMode}>
              <Eye size={12} />
              Preview
            </ModeButton>
          </div>

          {/* Body */}
          <div className="flex min-h-0 flex-1 gap-2">
            {(mode === 'edit' || mode === 'split') && (
              <div className="flex min-h-0 flex-1 flex-col rounded border border-border">
                <CodeMirror
                  value={draft}
                  onChange={(v) => setDraft(v)}
                  extensions={[markdown()]}
                  theme={editorTheme}
                  basicSetup={{
                    lineNumbers: false,
                    foldGutter: false,
                    autocompletion: false,
                    highlightActiveLine: false,
                    highlightActiveLineGutter: false,
                  }}
                  className="h-full overflow-auto text-13"
                  style={{ fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, monospace" }}
                  placeholder="# Collection name&#10;&#10;Document your endpoints, conventions, request examples, etc."
                />
              </div>
            )}
            {(mode === 'preview' || mode === 'split') && (
              <div
                className="prose-volt min-h-0 flex-1 overflow-auto rounded border border-border bg-bg p-3 text-13 text-text"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            )}
          </div>

          {/* Footer */}
          <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
            <span className="text-[10px] text-text-muted">
              {folderLocked ? FOLDER_READ_ONLY_HINT : 'Markdown · supports GFM (tables, fenced code, task lists).'}
            </span>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={save}
                disabled={!dirty || update.isPending || folderLocked}
              >
                {dirty ? 'Save' : 'Saved'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function ModeButton({
  current,
  value,
  onClick,
  children,
}: {
  current: ViewMode;
  value: ViewMode;
  onClick: (m: ViewMode) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => onClick(value)}
      className={cn(
        'flex items-center gap-1 rounded px-2 py-0.5 text-text-muted',
        current === value && 'bg-bg text-text shadow',
      )}
    >
      {children}
    </button>
  );
}
