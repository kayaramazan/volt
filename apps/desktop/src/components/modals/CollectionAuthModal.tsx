// Folder-level auth + headers. Requests (and sub-folders) whose auth is
// "Inherit from parent" use the nearest folder auth above them; folder headers
// go out with every request below the folder unless overridden by name.

import { lazy, Suspense, useEffect, useMemo, useState } from 'react';

import { collectInheritedHeaders, resolveEffectiveAuth, type InheritScope } from '@volt/shared';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { AuthEditor } from '@/components/request/AuthEditor';
import { InheritedHeaders } from '@/components/request/InheritedHeaders';
import { KeyValueEditor, type KeyValueRow } from '@/components/request/KeyValueEditor';
import { collectColChain } from '@/components/request/RequestEditor';
import { useCollections, useUpdateCollection, useWorkspaces } from '@/hooks/useData';
import { isTeamWorkspace } from '@/lib/auth-shared-secrets';
import { useReadOnlyCause, useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { FOLDER_READ_ONLY_HINT, ReadOnlyContext, readOnlyNote } from '@/lib/readonly';
import { showReadOnlyHint } from '@/stores/readonly';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { LastEditedLine } from '@/components/history/LastEdited';
import { FolderCollabBar } from '@/components/collab/CollabBar';
import type { EditMeta } from '@/lib/change-history';
import { useWorkspaceRole } from '@/hooks/useCollab';
import { useFolderLocks } from '@/hooks/useFolderLocks';
import { selectShare, useShare } from '@/stores/share';
import { Lock } from 'lucide-react';
import { ACCESS_COPY } from '@/lib/folder-access';
import { parseEditors } from '@/lib/folder-acl';

// F6-02: the Access tab is a lazy chunk, fetched only when the tab is selected.
const FolderAccessTab = lazy(() => import('@/components/modals/FolderAccessTab'));

type AuthValue = { type: string; [k: string]: unknown };

export function CollectionAuthModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'collection-auth';
  const collectionId = current.kind === 'collection-auth' ? current.collectionId : null;
  const initialTab = current.kind === 'collection-auth' ? (current.tab ?? 'auth') : 'auth';
  const { workspaceId } = useSelection();
  const { data: collections } = useCollections(workspaceId);
  const update = useUpdateCollection();
  // F1-02: a viewer sees the folder's auth and headers but cannot change them
  // (the trg_readonly_collections trigger would reject the save anyway).
  // F6-02: also read-only for a member in a folder only some members can edit.
  const folderLocks = useFolderLocks(workspaceId);
  const readOnly = useWorkspaceReadOnly(workspaceId) || (!!collectionId && folderLocks.has(collectionId));
  // F8-04: viewer or plan wording for the locked note.
  const readOnlyCause = useReadOnlyCause(workspaceId);
  const readOnlyText = readOnlyCause === null && readOnly ? FOLDER_READ_ONLY_HINT : readOnlyNote(readOnlyCause);
  // Folder auth syncs with the row: warn editors about typed-in credentials.
  const workspacesData = useWorkspaces().data;
  const shared = isTeamWorkspace(workspacesData, workspaceId) && !readOnly;
  // F6-02: the Access tab exists in team workspaces of a backend that sends `share`.
  const shareFlags = useShare(selectShare(workspaceId));
  const role = useWorkspaceRole(workspaceId);
  const showAccess = !!shareFlags && isTeamWorkspace(workspacesData, workspaceId);

  const collection = useMemo(
    () => (collections ?? []).find((c) => c.id === collectionId) as
      | (InheritScope & { id: string; name: string; parentId: string | null; editors?: unknown })
      | undefined,
    [collections, collectionId],
  );

  // Chain ABOVE this folder (direct parent first) — what it inherits from.
  const parentChain = useMemo(
    () =>
      collection?.parentId
        ? (collectColChain(collection.parentId, (collections ?? []) as never) as InheritScope[])
        : [],
    [collection?.parentId, collections],
  );
  const inheritedAuth = useMemo(() => {
    const { auth, source } = resolveEffectiveAuth({ type: 'inherit' }, parentChain);
    return { type: auth.type, sourceName: source?.name ?? null };
  }, [parentChain]);

  const [auth, setAuth] = useState<AuthValue>({ type: 'inherit' });
  const [headers, setHeaders] = useState<KeyValueRow[]>([]);
  const [tab, setTab] = useState<string>('auth');

  // Seed when the modal opens / switches folder. Not keyed on `collection`
  // itself: the list refetches on unrelated changes and would wipe edits.
  const loaded = !!collection;
  useEffect(() => {
    if (!isOpen || !collection) return;
    setAuth(((collection.auth as AuthValue | undefined) ?? { type: 'inherit' }) as AuthValue);
    setHeaders(((collection.headers as KeyValueRow[] | undefined) ?? []).map((h) => ({ ...h })));
    setTab(initialTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, collectionId, loaded]);

  const cleanHeaders = headers
    .filter((h) => h.key.trim() || h.value.trim())
    .map((h) => ({
      id: h.id,
      key: h.key,
      value: h.value,
      enabled: h.enabled !== false,
      ...(h.description ? { description: h.description } : {}),
    }));

  const dirty =
    !readOnly &&
    !!collection &&
    (JSON.stringify(auth) !== JSON.stringify(collection.auth ?? { type: 'inherit' }) ||
      JSON.stringify(cleanHeaders) !==
        JSON.stringify(
          ((collection.headers as KeyValueRow[] | undefined) ?? []).map((h) => ({
            id: h.id,
            key: h.key,
            value: h.value,
            enabled: h.enabled !== false,
            ...(h.description ? { description: h.description } : {}),
          })),
        ));

  async function save() {
    if (!collection) return;
    if (readOnly) {
      showReadOnlyHint();
      return;
    }
    await update.mutateAsync({ id: collection.id, auth, headers: cleanHeaders });
    close();
  }

  if (!isOpen) return null;

  const parentHeaderCount = collectInheritedHeaders(parentChain).length;
  const ownHeaderCount = cleanHeaders.filter((h) => h.enabled && h.key).length;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      title={collection ? `Auth & headers · ${collection.name}` : 'Auth & headers'}
      description="Shared by every request in this folder. Requests set to “Inherit from parent” use this auth; headers are sent unless a request defines one with the same name."
      className="max-w-3xl"
    >
      {!collection ? (
        <p className="text-xs text-text-muted">Folder not found.</p>
      ) : (
        <div className="flex h-[28rem] flex-col">
          {/* F4-02: "Last edited by" in the folder settings header; opens the history panel. */}
          {workspaceId && (
            <div className="mb-2 flex items-center justify-between gap-2">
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
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
            <TabsList>
              <TabsTrigger value="auth">
                Auth
                {auth.type !== 'inherit' && auth.type !== 'none' && (
                  <span className="ml-1 text-[10px] text-accent">●</span>
                )}
              </TabsTrigger>
              <TabsTrigger value="headers">
                Headers
                {ownHeaderCount > 0 && (
                  <span className="ml-1 text-[10px] text-text-muted">{ownHeaderCount}</span>
                )}
                {parentHeaderCount > 0 && (
                  <span className="ml-1 text-[10px] text-text-muted" title="Inherited from parent folders">
                    +{parentHeaderCount}
                  </span>
                )}
              </TabsTrigger>
              {showAccess && (
                <TabsTrigger value="access">
                  {ACCESS_COPY.tab}
                  {parseEditors(collection.editors) && <Lock size={10} className="ml-1 text-text-muted" aria-hidden />}
                </TabsTrigger>
              )}
            </TabsList>
            <TabsContent
              value="auth"
              className="min-h-0 flex-1 overflow-hidden rounded border border-border"
            >
              <AuthEditor
                auth={auth as never}
                onChange={readOnly ? showReadOnlyHint : (a) => setAuth(a as AuthValue)}
                inherited={inheritedAuth}
                subject="folder"
                shared={shared}
              />
            </TabsContent>
            <TabsContent
              value="headers"
              className="min-h-0 flex-1 overflow-y-auto rounded border border-border"
            >
              <InheritedHeaders chain={parentChain} ownHeaders={headers} subject="folder" />
              <ReadOnlyContext.Provider value={readOnly}>
                <KeyValueEditor
                  rows={headers}
                  onChange={readOnly ? showReadOnlyHint : setHeaders}
                  keyPlaceholder="Header"
                  valuePlaceholder="Value"
                  suggest="headers"
                />
              </ReadOnlyContext.Provider>
            </TabsContent>
            {showAccess && tab === 'access' && (
              <TabsContent value="access" className="min-h-0 flex-1 overflow-hidden rounded border border-border">
                <Suspense fallback={<p className="p-3 text-xs text-text-muted">{ACCESS_COPY.loading}</p>}>
                  <FolderAccessTab
                    workspaceId={workspaceId!}
                    folder={collection as never}
                    folders={(collections ?? []) as never}
                    isOwner={role === 'OWNER'}
                    folderAclOn={shareFlags?.folderAcl === true}
                  />
                </Suspense>
              </TabsContent>
            )}
          </Tabs>

          <div className="mt-3 flex items-center justify-end gap-2 border-t border-border pt-3">
            {readOnly && <span className="mr-auto text-xs text-text-muted">{readOnlyText}</span>}
            <Button variant="ghost" onClick={close}>
              {readOnly || tab === 'access' ? 'Close' : 'Cancel'}
            </Button>
            {!readOnly && tab !== 'access' && (
              <Button onClick={save} disabled={!dirty || update.isPending}>
                Save
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
