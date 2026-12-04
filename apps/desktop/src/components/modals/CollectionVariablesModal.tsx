// Collection (folder) variables: the same table as the environment editor.
// Values resolve above globals; a sub-folder overrides its parents and the
// active environment overrides all of them (electron/core/http/resolve.ts).
// Secret values stay on this device (variable_local_values, scope 'collection').

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Lock } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { useCollections, useUpdateCollection } from '@/hooks/useData';
import { useReadOnlyCause, useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { useFolderLocks } from '@/hooks/useFolderLocks';
import { FOLDER_READ_ONLY_HINT, readOnlyNote } from '@/lib/readonly';
import { duplicateVariableKeys } from '@/lib/variable-keys';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { VariableTable, toRow, toStored, type StoredVar, type VarRow } from '@/components/panels/VariableTable';

export function CollectionVariablesModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'collection-variables';
  const collectionId = current.kind === 'collection-variables' ? current.collectionId : null;
  const { workspaceId } = useSelection();
  const { data: collections } = useCollections(workspaceId);
  const update = useUpdateCollection();
  const folderLocks = useFolderLocks(workspaceId);
  const readOnly = useWorkspaceReadOnly(workspaceId) || (!!collectionId && folderLocks.has(collectionId));
  const cause = useReadOnlyCause(workspaceId);
  const readOnlyText = cause === null && readOnly ? FOLDER_READ_ONLY_HINT : readOnlyNote(cause);

  const collection = useMemo(
    () => (collections ?? []).find((c) => c.id === collectionId) as
      | { id: string; name: string; variables: StoredVar[] }
      | undefined,
    [collections, collectionId],
  );
  const [rows, setRows] = useState<VarRow[]>([]);

  // Seed on open / folder switch only: the list refetches on unrelated changes and would wipe edits.
  const loaded = !!collection;
  useEffect(() => {
    if (!isOpen || !collection) return;
    setRows((collection.variables ?? []).map(toRow));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, collectionId, loaded]);

  if (!isOpen) return null;

  const dups = duplicateVariableKeys(rows);
  const unsetSecrets = rows.filter((r) => r.secret && r.key.trim() && !r.value).length;
  const hasSecret = rows.some((r) => r.secret);

  async function save() {
    if (!collection || readOnly) return;
    await update.mutateAsync({ id: collection.id, variables: rows.filter((r) => r.key.trim()).map(toStored) });
    close();
  }

  /** "Set your value" on a secret: local only, so it also works read-only. */
  async function saveLocalValue(key: string, value: string) {
    if (!collection) return;
    const stored = collection.variables ?? [];
    const prev = stored.find((v) => v.key === key && v.secret === true);
    if (!prev || (prev.localValue ?? '') === value) return;
    await update.mutateAsync({
      id: collection.id,
      variables: stored.map((v) => (v === prev ? { ...v, localValue: value } : v)),
    });
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      title={collection ? `Variables · ${collection.name}` : 'Variables'}
      className="max-w-2xl"
    >
      <div className="flex h-[26rem] flex-col gap-2">
        {readOnly && (
          <p className="flex items-center gap-1 text-[11px] text-text-muted">
            <Lock size={11} />
            {readOnlyText}
          </p>
        )}
        {unsetSecrets > 0 && (
          <p className="flex items-center gap-1 text-[11px] text-warning">
            <AlertTriangle size={11} />
            {unsetSecrets === 1 ? '1 secret needs your value.' : `${unsetSecrets} secrets need your value.`}
          </p>
        )}
        <div className="flex-1 overflow-auto rounded border border-border">
          <VariableTable rows={rows} onChange={setRows} allowSecret onCommitLocal={saveLocalValue} readOnly={readOnly} />
        </div>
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
        <p className="text-[10px] text-text-muted">
          Use them as {'{{name}}'} in any request in this folder and its sub-folders. A sub-folder overrides its parent
          folders, the active environment overrides every folder, and folder variables override globals.
        </p>
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button variant="ghost" onClick={close}>
            {readOnly ? 'Close' : 'Cancel'}
          </Button>
          {!readOnly && (
            <Button variant="primary" onClick={save} disabled={update.isPending}>
              Save
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
