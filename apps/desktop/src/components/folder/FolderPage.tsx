// Folder tab: everything a folder can do on one page, as sections — overview
// (rendered docs), documentation (full-page markdown editor), auth, headers, variables, mocks and, in team workspaces,
// access. Opened by clicking a folder in the sidebar or any folder menu entry.
// Replaces the Documentation, Auth & headers, Variables and Mocks dialogs/tabs.

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Folder, Lock, Pencil } from 'lucide-react';

import { useCollections, useUpdateCollection, useWorkspaces } from '@/hooks/useData';
import { useWorkspaceReadOnly, useReadOnlyCause } from '@/hooks/useReadOnly';
import { useFolderLocks } from '@/hooks/useFolderLocks';
import { useWorkspaceRole } from '@/hooks/useCollab';
import { useMe, LastEditedLine } from '@/components/history/LastEdited';
import { FolderCollabBar } from '@/components/collab/CollabBar';
import { isTeamWorkspace } from '@/lib/auth-shared-secrets';
import { findWorkspace } from '@/lib/plan';
import { showPublicSection } from '@/lib/public-docs';
import { parseEditors } from '@/lib/folder-acl';
import { ACCESS_COPY } from '@/lib/folder-access';
import { FOLDER_READ_ONLY_HINT, readOnlyNote } from '@/lib/readonly';
import { folderTabKey, type FolderSection } from '@/lib/tabs';
import type { EditMeta } from '@/lib/change-history';
import { cn } from '@/lib/util';
import { isPanelDirty, usePanelDrafts } from '@/stores/panelDrafts';
import { showReadOnlyHint } from '@/stores/readonly';
import { selectShare, useShare } from '@/stores/share';
import { useSelection } from '@/stores/selection';
import { FolderAuthSection, FolderHeadersSection, FolderVariablesSection, type FolderRow } from './FolderSections';

// Heavy or rarely used sections load on first show.
const FolderDocs = lazy(() => import('@/components/folder/FolderDocs'));
const FolderDocumentation = lazy(() => import('@/components/folder/FolderDocumentation'));
const MocksPanel = lazy(() => import('@/components/panels/MocksPanel'));
const PublicPageSection = lazy(() => import('@/components/modals/PublicPageSection'));
const FolderAccessTab = lazy(() => import('@/components/modals/FolderAccessTab'));

const SECTION_LABEL: Record<FolderSection, string> = {
  overview: 'Overview',
  docs: 'Documentation',
  auth: 'Authorization',
  headers: 'Headers',
  variables: 'Variables',
  mocks: 'Mocks',
  access: ACCESS_COPY.tab,
};

export default function FolderPage({ workspaceId, collectionId }: { workspaceId: string; collectionId: string }) {
  const tabKey = folderTabKey(collectionId);
  const { data: collections } = useCollections(workspaceId);
  const collection = useMemo(
    () => (collections ?? []).find((c) => c.id === collectionId) as FolderRow | undefined,
    [collections, collectionId],
  );

  const workspaceReadOnly = useWorkspaceReadOnly(workspaceId);
  const folderLocks = useFolderLocks(workspaceId);
  const folderLocked = folderLocks.has(collectionId);
  const readOnly = workspaceReadOnly || folderLocked;
  const cause = useReadOnlyCause(workspaceId);
  const readOnlyText = cause === null && readOnly ? FOLDER_READ_ONLY_HINT : readOnlyNote(cause);

  const workspacesData = useWorkspaces().data;
  const team = isTeamWorkspace(workspacesData, workspaceId);
  const shareFlags = useShare(selectShare(workspaceId));
  const role = useWorkspaceRole(workspaceId);
  const { signedIn } = useMe();
  const wsRow = findWorkspace(workspacesData as never, workspaceId) as { localOnly?: boolean } | undefined;
  const showAccess = !!shareFlags && team;
  const showPublic = showPublicSection({
    signedIn,
    hasShareFlags: !!shareFlags,
    isTeamWorkspace: team,
    role,
    localOnly: wsRow?.localOnly,
  });
  const planReadOnly = cause === 'plan';

  const sections = useMemo(
    () => (['overview', 'docs', 'auth', 'headers', 'variables', 'mocks', ...(showAccess ? ['access'] : [])] as FolderSection[]),
    [showAccess],
  );
  const stored = useSelection((s) => s.folderSections[collectionId]);
  const section: FolderSection = stored && sections.includes(stored) ? stored : 'overview';
  const setSection = (s: FolderSection) => useSelection.getState().setFolderSection(collectionId, s);
  const focus = useSelection((s) => (s.folderFocus?.collectionId === collectionId ? s.folderFocus : null));

  const panelDirty = usePanelDrafts((s) => s.dirty);
  // Documentation drafts are keyed per document (`docs:<id>`), hence the prefix match.
  const sectionDirty = (s: FolderSection) =>
    isPanelDirty({ dirty: panelDirty }, tabKey) && Object.keys(panelDirty).some((k) => k.startsWith(`${tabKey}#${s}`));

  if (!collection) {
    return <p className="p-4 text-xs text-text-muted">{collections ? 'This folder no longer exists.' : 'Loading…'}</p>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      {/* Header: name (click to rename), last edited, teammates and comments. */}
      <div className="flex flex-shrink-0 items-center gap-3 border-b border-border px-4 py-2.5">
        <Folder size={16} className="shrink-0 text-accent" aria-hidden />
        <FolderName collection={collection} readOnly={readOnly} />
        {folderLocked && <Lock size={12} className="shrink-0 text-text-muted" aria-label="Read only" />}
        <div className="ml-auto flex min-w-0 items-center gap-3">
          <LastEditedLine
            meta={collection as EditMeta}
            workspaceId={workspaceId}
            table="collection"
            rowId={collection.id}
            name={collection.name}
          />
          <FolderCollabBar workspaceId={workspaceId} collectionId={collection.id} name={collection.name} />
        </div>
      </div>

      {/* Section strip. */}
      <div
        role="tablist"
        aria-label="Folder sections"
        className="flex h-9 flex-shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 text-13 [scrollbar-width:none]"
      >
        {sections.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={section === s}
            onClick={() => setSection(s)}
            className={cn(
              'relative flex h-full flex-shrink-0 items-center gap-1 px-2 text-text-muted transition-colors hover:text-text',
              section === s &&
                'text-text after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-accent',
            )}
          >
            {SECTION_LABEL[s]}
            <SectionBadge section={s} collection={collection} />
            {sectionDirty(s) && <span className="text-accent" aria-label="Unsaved changes">•</span>}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1">
        {section === 'overview' && (
          <div className="flex h-full min-h-0 flex-col">
            {showPublic && (
              <div className="flex-shrink-0 border-b border-border px-4 py-2">
                <Suspense fallback={null}>
                  <PublicPageSection
                    workspaceId={workspaceId}
                    collectionId={collection.id}
                    publishAllowed={shareFlags?.publish === true}
                    planReadOnly={planReadOnly}
                  />
                </Suspense>
              </div>
            )}
            <div className="min-h-0 flex-1">
              <Suspense fallback={<p className="p-4 text-xs text-text-muted">Loading documentation…</p>}>
                <FolderDocs
                  workspaceId={workspaceId}
                  collectionId={collection.id}
                  focusRequestId={focus?.requestId ?? null}
                  focusNonce={focus?.nonce}
                />
              </Suspense>
            </div>
          </div>
        )}
        {section === 'docs' && (
          <Suspense fallback={<p className="p-4 text-xs text-text-muted">Loading documentation…</p>}>
            <FolderDocumentation
              workspaceId={workspaceId}
              tabKey={tabKey}
              collection={collection}
              collections={(collections ?? []) as FolderRow[]}
              workspaceReadOnly={workspaceReadOnly}
              folderLocks={folderLocks}
              readOnlyText={readOnlyText}
            />
          </Suspense>
        )}
        {section === 'auth' && (
          <FolderAuthSection
            key={collection.id}
            tabKey={tabKey}
            workspaceId={workspaceId}
            collection={collection}
            collections={(collections ?? []) as FolderRow[]}
            readOnly={readOnly}
            readOnlyText={readOnlyText}
            shared={team && !readOnly}
          />
        )}
        {section === 'headers' && (
          <FolderHeadersSection
            key={collection.id}
            tabKey={tabKey}
            collection={collection}
            collections={(collections ?? []) as FolderRow[]}
            readOnly={readOnly}
            readOnlyText={readOnlyText}
          />
        )}
        {section === 'variables' && (
          <FolderVariablesSection
            key={collection.id}
            tabKey={tabKey}
            collection={collection}
            readOnly={readOnly}
            readOnlyText={readOnlyText}
          />
        )}
        {section === 'mocks' && (
          <Suspense fallback={null}>
            <MocksPanel workspaceId={workspaceId} collectionId={collection.id} />
          </Suspense>
        )}
        {section === 'access' && showAccess && (
          <Suspense fallback={<p className="p-4 text-xs text-text-muted">{ACCESS_COPY.loading}</p>}>
            <div className="h-full overflow-auto">
              <FolderAccessTab
                workspaceId={workspaceId}
                folder={collection as never}
                folders={(collections ?? []) as never}
                isOwner={role === 'OWNER'}
                folderAclOn={shareFlags?.folderAcl === true}
              />
            </div>
          </Suspense>
        )}
      </div>
    </div>
  );
}

/** Small hint next to a section label: auth set, header count, variable count, access limited. */
function SectionBadge({ section, collection }: { section: FolderSection; collection: FolderRow }) {
  if (section === 'auth') {
    const t = (collection.auth as { type?: string } | undefined)?.type;
    return t && t !== 'inherit' && t !== 'none' ? <span className="text-[10px] text-accent">●</span> : null;
  }
  const count =
    section === 'headers'
      ? (collection.headers ?? []).filter((h) => h.enabled !== false && h.key).length
      : section === 'variables'
        ? (collection.variables ?? []).filter((v) => v.key).length
        : section === 'mocks'
          ? (collection.mocks ?? []).length
          : 0;
  if (section === 'access') {
    return parseEditors(collection.editors) ? <Lock size={10} className="text-text-muted" aria-hidden /> : null;
  }
  return count > 0 ? <span className="text-[10px] text-text-muted">{count}</span> : null;
}

/** Folder name in the header; click (or the pencil) to rename in place. */
function FolderName({ collection, readOnly }: { collection: FolderRow; readOnly: boolean }) {
  const update = useUpdateCollection();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(collection.name);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setValue(collection.name);
  }, [collection.name, editing]);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  function start() {
    if (readOnly) {
      showReadOnlyHint();
      return;
    }
    setEditing(true);
  }
  function commit() {
    const name = value.trim();
    setEditing(false);
    if (name && name !== collection.name) update.mutate({ id: collection.id, name });
    else setValue(collection.name);
  }

  if (editing) {
    return (
      <input
        ref={input}
        value={value}
        maxLength={200}
        aria-label="Folder name"
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setValue(collection.name);
            setEditing(false);
          }
        }}
        className="min-w-0 max-w-md flex-1 rounded border border-accent bg-bg-elevated px-1.5 py-0.5 text-[15px] font-semibold text-text outline-none"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={start}
      title={readOnly ? collection.name : 'Rename'}
      className="group flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-bg-elevated"
    >
      <span className="truncate text-[15px] font-semibold text-text">{collection.name}</span>
      {!readOnly && <Pencil size={12} className="shrink-0 text-text-muted opacity-0 group-hover:opacity-100" aria-hidden />}
    </button>
  );
}
