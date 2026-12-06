// Auth, Headers and Variables sections of the folder tab (were the
// "Auth & headers" and "Variables" dialogs). Each section edits a working
// copy (useSectionDraft) and saves with its own button.

import { useMemo, type ReactNode } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';

import { collectInheritedHeaders, resolveEffectiveAuth, type InheritScope } from '@volt/shared';
import { Button } from '@/components/ui/Button';
import { AuthEditor } from '@/components/request/AuthEditor';
import { InheritedHeaders } from '@/components/request/InheritedHeaders';
import { KeyValueEditor, type KeyValueRow } from '@/components/request/KeyValueEditor';
import { collectColChain } from '@/components/request/RequestEditor';
import { VariableTable, toRow, toStored, type StoredVar, type VarRow } from '@/components/panels/VariableTable';
import { useUpdateCollection } from '@/hooks/useData';
import { ReadOnlyContext } from '@/lib/readonly';
import { duplicateVariableKeys } from '@/lib/variable-keys';
import { showReadOnlyHint } from '@/stores/readonly';
import { useSectionDraft } from './useSectionDraft';

type AuthValue = { type: string; [k: string]: unknown };

/** The collection row fields the folder tab reads. */
export type FolderRow = InheritScope & {
  id: string;
  name: string;
  parentId: string | null;
  description?: string;
  editors?: unknown;
  headers?: KeyValueRow[];
  variables?: StoredVar[];
  mocks?: unknown[];
};

/** Saved headers in the stored shape (blank rows dropped, `enabled` explicit). */
function cleanHeaders(rows: KeyValueRow[]) {
  return rows
    .filter((h) => h.key.trim() || h.value.trim())
    .map((h) => ({
      id: h.id,
      key: h.key,
      value: h.value,
      enabled: h.enabled !== false,
      ...(h.description ? { description: h.description } : {}),
    }));
}

/** Chain ABOVE a folder (direct parent first): what it inherits from. */
function useParentChain(collection: FolderRow, collections: FolderRow[]) {
  return useMemo(
    () => (collection.parentId ? (collectColChain(collection.parentId, collections as never) as InheritScope[]) : []),
    [collection.parentId, collections],
  );
}

/** Section frame: intro, scrolling body, footer with read-only note and Save/Discard. */
function SectionFrame({
  intro,
  children,
  readOnly,
  readOnlyText,
  dirty,
  saving,
  onSave,
  onDiscard,
  footerNote,
}: {
  intro: ReactNode;
  children: ReactNode;
  readOnly: boolean;
  readOnlyText: string | null;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  footerNote?: ReactNode;
}) {
  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-4xl flex-col px-4 py-3">
      <p className="mb-3 flex-shrink-0 text-xs text-text-muted">{intro}</p>
      <div className="min-h-0 flex-1 overflow-auto rounded border border-border">{children}</div>
      {footerNote && <div className="mt-2 flex-shrink-0 space-y-1">{footerNote}</div>}
      <div className="mt-3 flex flex-shrink-0 items-center justify-end gap-2 border-t border-border pt-3">
        {readOnly ? (
          <span className="mr-auto flex items-center gap-1 text-xs text-text-muted">
            <Lock size={11} />
            {readOnlyText}
          </span>
        ) : (
          <>
            {dirty && (
              <Button variant="ghost" onClick={onDiscard} disabled={saving}>
                Discard
              </Button>
            )}
            <Button variant="primary" onClick={onSave} disabled={!dirty || saving}>
              {dirty ? 'Save' : 'Saved'}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function FolderAuthSection({
  tabKey,
  collection,
  collections,
  readOnly,
  readOnlyText,
  shared,
}: {
  tabKey: string;
  workspaceId: string;
  collection: FolderRow;
  collections: FolderRow[];
  readOnly: boolean;
  readOnlyText: string | null;
  /** Folder auth syncs with the row: warn editors about typed-in credentials. */
  shared: boolean;
}) {
  const update = useUpdateCollection();
  const parentChain = useParentChain(collection, collections);
  const inherited = useMemo(() => {
    const { auth, source } = resolveEffectiveAuth({ type: 'inherit' }, parentChain);
    return { type: auth.type, sourceName: source?.name ?? null };
  }, [parentChain]);
  const saved = (collection.auth as AuthValue | undefined) ?? { type: 'inherit' };
  const { draft, setDraft, dirty, reset } = useSectionDraft<AuthValue>(
    tabKey,
    'auth',
    saved,
    (a, b) => JSON.stringify(a) === JSON.stringify(b),
    readOnly,
  );

  async function save() {
    if (readOnly || !draft) return;
    await update.mutateAsync({ id: collection.id, auth: draft as never });
  }

  return (
    <SectionFrame
      intro="Requests and sub-folders set to “Inherit from parent” use this auth."
      readOnly={readOnly}
      readOnlyText={readOnlyText}
      dirty={dirty}
      saving={update.isPending}
      onSave={save}
      onDiscard={reset}
    >
      <AuthEditor
        auth={(draft ?? saved) as never}
        onChange={readOnly ? showReadOnlyHint : (a) => setDraft(a as AuthValue)}
        inherited={inherited}
        subject="folder"
        shared={shared}
      />
    </SectionFrame>
  );
}

export function FolderHeadersSection({
  tabKey,
  collection,
  collections,
  readOnly,
  readOnlyText,
}: {
  tabKey: string;
  collection: FolderRow;
  collections: FolderRow[];
  readOnly: boolean;
  readOnlyText: string | null;
}) {
  const update = useUpdateCollection();
  const parentChain = useParentChain(collection, collections);
  const saved = useMemo(() => (collection.headers ?? []).map((h) => ({ ...h })), [collection.headers]);
  const { draft, setDraft, dirty, reset } = useSectionDraft<KeyValueRow[]>(
    tabKey,
    'headers',
    saved,
    (a, b) => JSON.stringify(cleanHeaders(a)) === JSON.stringify(cleanHeaders(b)),
    readOnly,
  );
  const rows = draft ?? saved;

  async function save() {
    if (readOnly) return;
    const clean = cleanHeaders(rows);
    await update.mutateAsync({ id: collection.id, headers: clean });
    setDraft(clean);
  }

  const parentCount = collectInheritedHeaders(parentChain).length;
  return (
    <SectionFrame
      intro={
        <>
          Sent with every request in this folder, unless a request sets a header with the same name.
          {parentCount > 0 && ` Headers from parent folders are listed first.`}
        </>
      }
      readOnly={readOnly}
      readOnlyText={readOnlyText}
      dirty={dirty}
      saving={update.isPending}
      onSave={save}
      onDiscard={reset}
    >
      <InheritedHeaders chain={parentChain} ownHeaders={rows} subject="folder" />
      <ReadOnlyContext.Provider value={readOnly}>
        <KeyValueEditor
          rows={rows}
          onChange={readOnly ? showReadOnlyHint : setDraft}
          keyPlaceholder="Header"
          valuePlaceholder="Value"
          suggest="headers"
        />
      </ReadOnlyContext.Provider>
    </SectionFrame>
  );
}

export function FolderVariablesSection({
  tabKey,
  collection,
  readOnly,
  readOnlyText,
}: {
  tabKey: string;
  collection: FolderRow;
  readOnly: boolean;
  readOnlyText: string | null;
}) {
  const update = useUpdateCollection();
  const saved = useMemo(() => (collection.variables ?? []).map(toRow), [collection.variables]);
  const keyed = (rows: VarRow[]) => JSON.stringify(rows.filter((r) => r.key.trim()).map(toStored));
  const { draft, setDraft, dirty, reset } = useSectionDraft<VarRow[]>(
    tabKey,
    'variables',
    saved,
    (a, b) => keyed(a) === keyed(b),
    readOnly,
  );
  const rows = draft ?? saved;

  async function save() {
    if (readOnly) return;
    await update.mutateAsync({ id: collection.id, variables: rows.filter((r) => r.key.trim()).map(toStored) });
  }

  /** "Set your value" on a secret: local only, so it also works read-only. */
  async function saveLocalValue(key: string, value: string) {
    const stored = collection.variables ?? [];
    const prev = stored.find((v) => v.key === key && v.secret === true);
    if (!prev || (prev.localValue ?? '') === value) return;
    await update.mutateAsync({
      id: collection.id,
      variables: stored.map((v) => (v === prev ? { ...v, localValue: value } : v)),
    });
  }

  const dups = duplicateVariableKeys(rows);
  const unsetSecrets = rows.filter((r) => r.secret && r.key.trim() && !r.value).length;
  const hasSecret = rows.some((r) => r.secret);

  return (
    <SectionFrame
      intro={
        <>
          Use them as {'{{name}}'} in any request in this folder and its sub-folders. A sub-folder overrides its parent
          folders, the active environment overrides every folder, and folder variables override globals.
        </>
      }
      readOnly={readOnly}
      readOnlyText={readOnlyText}
      dirty={dirty}
      saving={update.isPending}
      onSave={save}
      onDiscard={reset}
      footerNote={
        <>
          {unsetSecrets > 0 && (
            <p className="flex items-center gap-1 text-[11px] text-warning">
              <AlertTriangle size={11} />
              {unsetSecrets === 1 ? '1 secret needs your value.' : `${unsetSecrets} secrets need your value.`}
            </p>
          )}
          {hasSecret && (
            <p className="flex items-center gap-1 text-[11px] text-text-muted">
              <Lock size={11} />
              Secret values are stored only on this device.
            </p>
          )}
          {dups.length > 0 && (
            <p className="text-[10px] text-warning">
              Duplicate variable name{dups.length > 1 ? 's' : ''}: {dups.join(', ')} — the last row wins.
            </p>
          )}
        </>
      }
    >
      <VariableTable rows={rows} onChange={setDraft} allowSecret onCommitLocal={saveLocalValue} readOnly={readOnly} />
    </SectionFrame>
  );
}
