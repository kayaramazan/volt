import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Globe, Layers, Lock, Plus, Trash2 } from 'lucide-react';

import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { GlobalsEditor } from './GlobalsEditor';
import { VariableTable, toRow, toStored, type StoredVar, type VarRow } from './VariableTable';
import {
  useCreateEnvironment,
  useDeleteEnvironment,
  useEnvironments,
  useGlobals,
  useUpdateEnvironment,
} from '@/hooks/useData';
import { useSelection } from '@/stores/selection';
import { isSourceDirty, stashPanelDraft, takePanelDraft, usePanelDrafts } from '@/stores/panelDrafts';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { ENVIRONMENTS_TAB_KEY, GLOBALS_TARGET, NEW_ENV_TARGET } from '@/lib/tabs';
import { cn } from '@/lib/util';
import { confirmDialog } from '@/stores/confirm';

const GLOBALS_TAB = GLOBALS_TARGET;
const SOURCE = 'env';

interface EnvDraft {
  selectedId: string | null;
  name: string;
  variables: VarRow[];
}

/**
 * Environments tab (was a modal): Globals + environments on the left, the
 * selected one's editor on the right. Only mounted while the tab is active;
 * unsaved edits are stashed on unmount and restored when the tab is shown
 * again (see stores/panelDrafts), and the tab shows a dirty dot.
 */
export default function EnvironmentsPanel({ workspaceId }: { workspaceId: string }) {
  const target = useSelection((s) => s.envTarget);
  // Variable to focus; taken from the landing request, then the request is cleared
  // so re-mounting the tab later does not jump back.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  // Globals' Save button is portaled into the title row, next to where an environment's sits.
  const [globalsActions, setGlobalsActions] = useState<HTMLDivElement | null>(null);

  // F1-02: viewers open the editor read-only (the Globals tab is GlobalsEditor,
  // with the same rules).
  const wsReadOnly = useWorkspaceReadOnly(workspaceId);
  const qc = useQueryClient();
  const { data: environments } = useEnvironments(workspaceId);
  const { data: globals } = useGlobals(workspaceId);
  const create = useCreateEnvironment();
  const update = useUpdateEnvironment();
  const del = useDeleteEnvironment();

  const [restored] = useState(() => takePanelDraft<EnvDraft>(ENVIRONMENTS_TAB_KEY, SOURCE));
  // selectedId: env uuid | GLOBALS_TAB | null (new-env form)
  const [selectedId, setSelectedId] = useState<string | null>(restored ? restored.selectedId : null);
  const [name, setName] = useState(restored?.name ?? '');
  const [variables, setVariables] = useState<VarRow[]>(restored?.variables ?? []);
  // Which row the form currently shows (the form lags one render behind selectedId).
  const [loadedId, setLoadedId] = useState<string | null>(restored ? restored.selectedId : null);
  const restoredPending = useRef(restored !== undefined);

  const isGlobals = selectedId === GLOBALS_TAB;
  const selected = useMemo(
    () => (isGlobals ? null : environments?.find((e) => e.id === selectedId) ?? null),
    [environments, selectedId, isGlobals],
  );

  const dirty = useMemo(() => {
    if (wsReadOnly || isGlobals) return false;
    if (!selected) {
      return selectedId === null && (name.trim() !== '' || variables.some((v) => v.key.trim() || v.value));
    }
    if (loadedId !== selected.id) return false;
    const cur = JSON.stringify([name.trim() || selected.name, variables.filter((v) => v.key.trim()).map(toStored)]);
    const saved = JSON.stringify([
      selected.name,
      (selected.variables as StoredVar[]).map(toRow).filter((v) => v.key.trim()).map(toStored),
    ]);
    return cur !== saved;
  }, [wsReadOnly, isGlobals, selected, selectedId, loadedId, name, variables]);
  const dirtyRef = useRef(dirty || restored !== undefined);
  dirtyRef.current = dirty || (restoredPending.current && restored !== undefined);

  useEffect(() => {
    usePanelDrafts.getState().setDirty(ENVIRONMENTS_TAB_KEY, SOURCE, dirty);
  }, [dirty]);

  // Unmount (another tab shown): keep unsaved edits for when the tab returns.
  // Skipped when the tab itself was closed (the store already forgot the dirty flag).
  const latest = useRef<EnvDraft>({ selectedId, name, variables });
  latest.current = { selectedId, name, variables };
  useEffect(
    () => () => {
      if (isSourceDirty(ENVIRONMENTS_TAB_KEY, SOURCE)) stashPanelDraft(ENVIRONMENTS_TAB_KEY, SOURCE, latest.current);
    },
    [],
  );

  // Landing: the requested env (or Globals), else the first env, else Globals.
  // Only once per request — the environments list refetches after every save /
  // sync tick, and re-running this would bounce the user back to the first
  // environment mid-edit. Never overrides unsaved edits.
  const autoSelectedRef = useRef(false);
  const lastNonceRef = useRef<number | null>(null);
  useEffect(() => {
    const nonce = target?.nonce ?? null;
    if (nonce !== null && nonce !== lastNonceRef.current) {
      lastNonceRef.current = nonce;
      autoSelectedRef.current = false;
      setFocusKey(target?.focusKey ?? null);
      useSelection.setState({ envTarget: null });
    }
    if (autoSelectedRef.current) return;
    if (dirtyRef.current) {
      autoSelectedRef.current = true;
      return;
    }
    if (target?.environmentId === NEW_ENV_TARGET) {
      // "New environment…" from the top bar / command palette.
      autoSelectedRef.current = true;
      setSelectedId(null);
      setName('');
      setVariables([]);
      // After the menu / palette that asked for it has closed and handed focus back to its opener.
      setTimeout(() => nameRef.current?.focus(), 100);
      return;
    }
    if (target?.environmentId) {
      autoSelectedRef.current = true;
      setSelectedId(target.environmentId);
      return;
    }
    if (environments === undefined) return; // still loading
    autoSelectedRef.current = true;
    setSelectedId(environments[0]?.id ?? GLOBALS_TAB);
  }, [target?.nonce, target?.environmentId, target?.focusKey, environments]);

  // Sync form when the selected env / globals tab changes
  useEffect(() => {
    if (restoredPending.current) {
      if (!restored || restored.selectedId === null || restored.selectedId === GLOBALS_TAB || selected) {
        restoredPending.current = false;
      }
      return;
    }
    if (selected) {
      setName(selected.name);
      setVariables((selected.variables as StoredVar[]).map(toRow));
      setLoadedId(selected.id);
    } else {
      setName('');
      setVariables([]);
      setLoadedId(null);
    }
  }, [selected, restored]);

  // Duplicate keys: the last row wins at resolve time, warn so it's not silent.
  const duplicateKeys = useMemo(() => {
    const seen = new Set<string>();
    const dups = new Set<string>();
    for (const v of variables) {
      const k = v.key.trim();
      if (!k) continue;
      if (seen.has(k)) dups.add(k);
      seen.add(k);
    }
    return Array.from(dups);
  }, [variables]);

  async function save() {
    if (!workspaceId) return;
    const cleanedVars = variables.filter((v) => v.key.trim()).map(toStored);

    if (selected) {
      await update.mutateAsync({
        id: selected.id,
        name: name.trim() || selected.name,
        variables: cleanedVars,
      });
    } else {
      const trimmed = name.trim();
      if (!trimmed) return;
      const created = (await create.mutateAsync({ workspaceId, name: trimmed })) as
        | { id: string }
        | undefined;
      if (created?.id && cleanedVars.length > 0) {
        await update.mutateAsync({ id: created.id, variables: cleanedVars });
      }
      if (created?.id) setSelectedId(created.id);
    }
  }

  /**
   * "Set your value" cell: Enter/blur saves this device's value right away.
   * Only the local table changes (the shared row is identical), so it works
   * in view-only workspaces and creates no sync traffic.
   */
  async function saveLocalValue(key: string, value: string) {
    if (!selected) return;
    const stored = selected.variables as StoredVar[];
    const prev = stored.find((v) => v.key === key && v.secret === true);
    if (!prev || (prev.localValue ?? '') === value) return;
    await update.mutateAsync({
      id: selected.id,
      variables: stored.map((v) => (v === prev ? { ...v, localValue: value } : v)),
    });
  }

  const unsetSecretCount = variables.filter((v) => v.secret && v.key.trim() && !v.value).length;
  const hasSecret = variables.some((v) => v.secret);
  const willSync = variables.some((v) => v.loadedSecret && !v.secret && v.value);

  async function remove() {
    if (!selected) return;
    const ok = await confirmDialog({
      title: `Delete environment "${selected.name}"?`,
      message: 'Its variables are deleted. Requests that use them will show them as unresolved.',
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    await del.mutateAsync(selected.id);
    // Main process clears the active pointer if this env was active; refetch
    // so the TopBar dropdown and {{var}} resolution drop it immediately.
    qc.invalidateQueries({ queryKey: ['active-env', workspaceId] });
    setSelectedId(null);
  }

  /** Switch the list selection; unsaved edits of the current form are not carried over, so ask first. */
  async function choose(next: string | null) {
    if (next === selectedId) return;
    if (dirty && !(await confirmDialog({
      title: 'Discard unsaved changes?',
      message: 'Your edits to this environment are not saved yet.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep editing',
      tone: 'danger',
    }))) return;
    setSelectedId(next);
  }

  async function newEnvironment() {
    if (dirty && !(await confirmDialog({
      title: 'Discard unsaved changes?',
      message: 'Your edits to this environment are not saved yet.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep editing',
      tone: 'danger',
    }))) return;
    setSelectedId(null);
    setName('');
    setVariables([]);
    // Focus the name only on an explicit "New environment": an input focused on
    // every tab open keeps a caret blinking (and the renderer busy) while idle.
    requestAnimationFrame(() => nameRef.current?.focus());
  }

  const saving = create.isPending || update.isPending;
  const globalsCount = Object.keys(globals ?? {}).length;

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex h-11 flex-shrink-0 items-center gap-2 border-b border-border px-4">
        <Layers size={14} className="text-accent" aria-hidden />
        <h2 className="text-sm font-semibold text-text">Environments</h2>
        {dirty && <span className="text-[11px] text-text-muted">Unsaved changes</span>}
        {isGlobals && <div ref={setGlobalsActions} className="ml-auto flex items-center gap-2" />}
        {!isGlobals && (
          <div className="ml-auto flex items-center gap-2">
            {selected && !wsReadOnly && (
              <Button size="sm" variant="danger" onClick={remove}>
                <Trash2 size={12} />
                Delete
              </Button>
            )}
            {!wsReadOnly && (
              <Button
                size="sm"
                variant="primary"
                onClick={save}
                disabled={saving || (!selected && !name.trim()) || (!!selected && !dirty)}
              >
                {selected ? 'Save' : 'Create'}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* List */}
        <div className="flex w-56 flex-shrink-0 flex-col border-r border-border p-2">
          <div className="flex-1 overflow-auto">
            {/* Globals — pinned first so users find them next to envs */}
            <button
              type="button"
              onClick={() => choose(GLOBALS_TAB)}
              className={cn(
                'flex w-full items-center gap-1.5 truncate rounded px-2 py-1 text-left text-xs',
                isGlobals
                  ? 'bg-bg-elevated text-text'
                  : 'text-text-muted hover:bg-bg-elevated/60',
              )}
              title="Globals (per-device, settable from scripts)"
            >
              <Globe size={11} />
              Globals
              {globalsCount > 0 && (
                <span className="ml-auto text-[10px] text-text-muted">{globalsCount}</span>
              )}
            </button>

            <div className="my-1 border-t border-border" />

            {/* At the top of the list so it is found without scrolling; selected while the form is "new". */}
            {!wsReadOnly && (
              <button
                type="button"
                onClick={newEnvironment}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs',
                  selectedId === null ? 'bg-bg-elevated text-accent' : 'text-accent hover:bg-bg-elevated/60',
                )}
              >
                <Plus size={11} />
                New environment
              </button>
            )}

            {(environments ?? []).map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => choose(e.id)}
                className={cn(
                  'block w-full truncate rounded px-2 py-1 text-left text-xs',
                  selectedId === e.id
                    ? 'bg-bg-elevated text-text'
                    : 'text-text-muted hover:bg-bg-elevated/60',
                )}
                title={e.name}
              >
                {e.name}
              </button>
            ))}
            {(environments ?? []).length === 0 && (
              <p className="px-2 py-1 text-xs text-text-muted">
                No environments yet. An environment holds values like a base URL or token per stage (Local,
                Staging, Production).
              </p>
            )}
          </div>
        </div>

        {/* Right: the Globals entry is the GlobalsEditor itself (F3-01). */}
        {isGlobals ? (
          <div className="min-w-0 flex-1 overflow-auto p-4">
            <GlobalsEditor workspaceId={workspaceId} actionsEl={globalsActions} />
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
            <div>
              <label className="mb-1 block text-xs text-text-muted">
                {selected ? 'Name' : 'New environment name'}
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                readOnly={wsReadOnly}
                placeholder="e.g. Production"
                ref={nameRef}
              />
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <label className="mb-1 block text-xs text-text-muted">Variables</label>
              {unsetSecretCount > 0 && (
                <p className="mb-1 flex items-center gap-1 text-[11px] text-warning">
                  <AlertTriangle size={11} />
                  {unsetSecretCount === 1 ? '1 secret needs your value.' : `${unsetSecretCount} secrets need your value.`}
                </p>
              )}
              <div className="min-h-0 flex-1 overflow-auto rounded border border-border">
                <VariableTable
                  rows={variables}
                  onChange={setVariables}
                  allowSecret
                  focusKey={focusKey}
                  onCommitLocal={selected ? saveLocalValue : undefined}
                  readOnly={wsReadOnly}
                />
              </div>
              {hasSecret && (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-text-muted">
                  <Lock size={11} />
                  Secret values are stored only on this device.
                </p>
              )}
              {willSync && (
                <p className="mt-1 text-[11px] text-text-muted">Value will now sync to the team.</p>
              )}
              {duplicateKeys.length > 0 && (
                <p className="mt-1 text-[10px] text-warning">
                  Duplicate variable name{duplicateKeys.length > 1 ? 's' : ''}:{' '}
                  {duplicateKeys.join(', ')} — the last row wins.
                </p>
              )}
              <p className="mt-1 text-[10px] text-text-muted">
                Reference variables in your requests as {'{{name}}'}. Environment values override collection and global values.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

