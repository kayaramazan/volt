import { useEffect, useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { useDeleteGlobal, useGlobalsView, useSaveGlobals, useWorkspaces } from '@/hooks/useData';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';

import { VariableTable, toRow, toStored, type StoredVar, type VarRow } from './EditEnvironmentModal';

/**
 * Globals of the selected workspace (F3-01, docs/decisions/F3-ui.md). The
 * list on top is shared with the team and saved explicitly; secrets follow
 * the F1-04 "Set your value" pattern. Values written by scripts
 * (`volt.globals.set`) and chain extracts stay on this device and are listed
 * under "On this device only". All are read by `{{name}}` substitution as
 * the lowest-priority layer.
 */
export function GlobalsModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'globals';
  const { workspaceId } = useSelection();
  const workspace = useWorkspaceRow(workspaceId);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      title={workspace ? `Globals · ${workspace.name}` : 'Globals'}
      className="max-w-xl"
    >
      <GlobalsEditor workspaceId={workspaceId} active={isOpen} onClose={close} />
    </Dialog>
  );
}

function useWorkspaceRow(workspaceId: string | null) {
  const { data: workspaces } = useWorkspaces();
  return useMemo(
    () => [...(workspaces?.personal ?? []), ...(workspaces?.team ?? [])].find((w) => w.id === workspaceId) ?? null,
    [workspaces, workspaceId],
  );
}

/**
 * The globals editor itself: GlobalsModal and the Globals tab of the
 * Environments editor render this same component (same data, same rules).
 */
export function GlobalsEditor({
  workspaceId,
  active,
  onClose,
  closeLabel = 'Close',
}: {
  workspaceId: string | null;
  /** Load only while shown. */
  active: boolean;
  onClose: () => void;
  closeLabel?: string;
}) {
  const workspace = useWorkspaceRow(workspaceId);
  const readOnly = useWorkspaceReadOnly(workspaceId);
  // Loaded while shown only; refreshed by data:changed(globals) after a pull.
  const { data: view } = useGlobalsView(workspaceId, active);
  const save = useSaveGlobals();
  const delG = useDeleteGlobal(workspaceId);

  const [rows, setRows] = useState<VarRow[]>([]);
  useEffect(() => {
    if (active) setRows(((view?.variables ?? []) as StoredVar[]).map(toRow));
  }, [active, view]);

  async function submit() {
    if (!workspaceId) return;
    await save.mutateAsync({ workspaceId, variables: rows.filter((r) => r.key.trim()).map(toStored) });
  }

  /**
   * "Set your value" cell: saves this device's value right away. The shared
   * list is unchanged, so it works in view-only workspaces and never syncs.
   */
  async function saveLocalValue(key: string, value: string) {
    if (!workspaceId || !view) return;
    const stored = view.variables as StoredVar[];
    const prev = stored.find((v) => v.key === key && v.secret === true);
    if (!prev || (prev.localValue ?? '') === value) return;
    await save.mutateAsync({
      workspaceId,
      variables: stored.map((v) => (v === prev ? { ...v, localValue: value } : v)),
    });
  }

  const isTeam = workspace?.ownerTeamId != null;
  const localOnly = view?.localOnly ?? [];

  return (
      <div className="space-y-4">
        <p className="text-xs text-text-muted">
          {isTeam
            ? 'Shared with your team in this workspace. Values set by scripts and chain extracts stay on this device.'
            : 'Variables for this workspace. Values set by scripts and chain extracts stay on this device.'}
        </p>

        <div className="max-h-[22rem] overflow-auto rounded-md border border-border">
          <VariableTable
            rows={rows}
            onChange={setRows}
            allowSecret
            onCommitLocal={saveLocalValue}
            readOnly={readOnly}
          />

          {localOnly.length > 0 && (
            <>
              <div className="flex items-center gap-2 px-2 pb-1 pt-3" role="separator">
                <span className="text-[11px] text-text-muted">On this device only</span>
                <span className="h-px flex-1 bg-border" />
              </div>
              <ul>
                {localOnly.map(({ key, value }) => (
                  <li
                    key={key}
                    className="group flex items-center gap-2 border-b border-border/40 px-2 py-1.5 last:border-b-0"
                  >
                    <span className="w-32 truncate font-mono text-xs text-text" title={key}>
                      {key}
                    </span>
                    <span className="flex-1 truncate font-mono text-xs text-text-muted" title={value}>
                      {value}
                    </span>
                    <button
                      type="button"
                      onClick={() => delG.mutate(key)}
                      className="rounded p-1 text-text-muted opacity-0 hover:bg-bg hover:text-error focus:opacity-100 group-hover:opacity-100"
                      title={`Delete ${key}`}
                      aria-label={`Delete ${key}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button variant="ghost" onClick={onClose}>
            {closeLabel}
          </Button>
          {!readOnly && (
            <Button variant="primary" onClick={submit} disabled={save.isPending || !workspaceId}>
              Save
            </Button>
          )}
        </div>
      </div>
  );
}
