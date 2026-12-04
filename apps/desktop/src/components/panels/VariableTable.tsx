import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Eye, EyeOff, KeyRound, Trash2 } from 'lucide-react';

import { HighlightedInput } from '@/components/ui/HighlightedInput';
import { cn, rowId } from '@/lib/util';

export interface VarRow {
  id: string;
  key: string;
  /** Shown value. For a secret it is this device's value (F1-04). */
  value: string;
  enabled: boolean;
  secret: boolean;
  /** Non-secret only: this device's override (e.g. set by a script); null = shared value. */
  localValue: string | null;
  /** Secret when loaded: unmarking it makes the value sync. */
  loadedSecret: boolean;
}

export type StoredVar = {
  key: string;
  value: string;
  enabled?: boolean;
  secret?: boolean;
  localValue?: string | null;
};

/** Stored variable → editor row (a secret shows this device's value). */
export function toRow(v: StoredVar): VarRow {
  const secret = v.secret === true;
  return {
    id: rowId('var'),
    key: v.key,
    value: secret ? v.localValue ?? v.value : v.value,
    enabled: v.enabled !== false,
    secret,
    localValue: secret ? null : v.localValue ?? null,
    loadedSecret: secret,
  };
}

/**
 * Editor row → variable for env:update. A secret's value goes to `localValue`
 * (main keeps it on this device, the shared value stays ""); an empty one
 * clears this device's value.
 */
export function toStored(v: VarRow) {
  const key = v.key.trim();
  return v.secret
    ? { key, value: '', localValue: v.value, secretRef: null, enabled: v.enabled, secret: true }
    : { key, value: v.value, localValue: v.localValue, secretRef: null, enabled: v.enabled, secret: false };
}

// ─────────────────────────────────────────────────────────
// Variable table — like KeyValueEditor but with a per-row "secret" toggle
// (masks the value, Postman's secret type) and a stable enabled checkbox.
// Always keeps one empty trailing row to type into.
// ─────────────────────────────────────────────────────────

function emptyRow(): VarRow {
  return { id: rowId('var'), key: '', value: '', enabled: true, secret: false, localValue: null, loadedSecret: false };
}

function withEmptyTail(rows: VarRow[]): VarRow[] {
  const last = rows[rows.length - 1];
  if (!last || last.key || last.value) return [...rows, emptyRow()];
  return rows;
}

function stripEmptyTail(rows: VarRow[]): VarRow[] {
  const last = rows[rows.length - 1];
  if (last && !last.key && !last.value) return rows.slice(0, -1);
  return rows;
}

/** Shared by the Environments, Globals and collection-variables editors. */
export function VariableTable({
  rows,
  onChange,
  allowSecret,
  focusKey,
  onCommitLocal,
  readOnly = false,
}: {
  rows: VarRow[];
  onChange: (rows: VarRow[]) => void;
  allowSecret: boolean;
  /** Focus this variable's value cell once (F1-04 "Set value"). */
  focusKey?: string | null;
  /** Save a secret's local value right away ("Set your value" cell). */
  onCommitLocal?: (key: string, value: string) => void | Promise<void>;
  /** F1-02 view-only: cells readOnly, no add/delete; secret rows keep the local value cell. */
  readOnly?: boolean;
}) {
  const [internal, setInternal] = useState<VarRow[]>(() => withEmptyTail(rows));
  // Per-row "reveal" state for secrets (not persisted).
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const containerRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<string | null>(null);

  useEffect(() => {
    setInternal(withEmptyTail(rows));
  }, [rows]);

  useEffect(() => {
    if (!focusKey || focusedRef.current === focusKey) return;
    const el = Array.from(
      containerRef.current?.querySelectorAll<HTMLInputElement>('input[data-var-key]') ?? [],
    ).find((i) => i.dataset.varKey === focusKey);
    if (!el) return;
    focusedRef.current = focusKey;
    el.focus();
  }, [focusKey, internal]);

  function setRows(next: VarRow[]) {
    const cleaned = withEmptyTail(next);
    setInternal(cleaned);
    onChange(stripEmptyTail(cleaned));
  }
  function patch(id: string, p: Partial<VarRow>) {
    setRows(internal.map((r) => (r.id === id ? { ...r, ...p } : r)));
  }
  function remove(id: string) {
    setRows(internal.filter((r) => r.id !== id));
  }
  function toggleReveal(id: string) {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div ref={containerRef} className="flex flex-col">
      {(readOnly ? stripEmptyTail(internal) : internal).map((row, i) => {
        const isLast = !readOnly && i === internal.length - 1;
        const isEmpty = !row.key && !row.value;
        const masked = row.secret && !revealed.has(row.id);
        // A secret with no value on this device: "Set your value" cell.
        const needsValue = row.secret && !!row.key && !row.value;
        const commit = (value: string) => {
          if (row.secret && row.key && onCommitLocal) void onCommitLocal(row.key, value);
        };
        return (
          <div
            key={row.id}
            className={cn(
              'group flex items-center gap-1 border-b border-border/40 px-1 py-0.5',
              !row.enabled && !isEmpty && 'opacity-60',
            )}
          >
            <input
              type="checkbox"
              checked={row.enabled}
              onChange={(e) => patch(row.id, { enabled: e.target.checked })}
              disabled={isEmpty || readOnly}
              title={row.enabled ? 'Enabled — click to skip during resolution' : 'Disabled'}
              className="h-3 w-3 accent-accent disabled:opacity-30"
            />
            <HighlightedInput
              flat
              varPopup={false}
              value={row.key}
              onChange={(e) => patch(row.id, { key: e.target.value })}
              placeholder="Variable name"
              className="flex-1"
              readOnly={readOnly}
            />
            {allowSecret && (
              <button
                type="button"
                onClick={() =>
                  patch(
                    row.id,
                    row.secret
                      ? // Unmark: this device's value becomes the shared (synced) one.
                        { secret: false, localValue: null }
                      : // Mark: the value this device uses becomes the local secret value.
                        { secret: true, value: row.localValue ?? row.value, localValue: null },
                  )
                }
                disabled={isEmpty || readOnly}
                aria-pressed={row.secret}
                aria-label={row.secret ? 'Secret' : 'Mark as secret'}
                title={
                  row.loadedSecret && !row.secret
                    ? 'Value will now sync to the team.'
                    : 'Secret: the value stays on this device only and is never synced.'
                }
                className={cn(
                  'rounded p-1 disabled:opacity-0',
                  row.secret ? 'text-warning' : 'text-text-muted hover:bg-bg hover:text-text',
                )}
              >
                <KeyRound size={11} />
              </button>
            )}
            {masked ? (
              <input
                type="password"
                data-var-key={row.key}
                value={row.value}
                onChange={(e) => patch(row.id, { value: e.target.value })}
                onBlur={(e) => commit(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
                }}
                placeholder={row.secret ? 'Set your value' : 'Value'}
                aria-label={needsValue ? `Set your value for ${row.key}` : undefined}
                autoComplete="off"
                className="h-7 flex-1 rounded-sm bg-transparent px-[10px] font-mono text-13 text-text focus:bg-bg-elevated focus:outline-none"
              />
            ) : (
              <HighlightedInput
                flat
                varPopup={false}
                value={row.value}
                // Editing the shared value drops this device's override.
                onChange={(e) => patch(row.id, { value: e.target.value, localValue: null })}
                onBlur={(e) => commit(e.target.value)}
                placeholder={row.secret ? 'Set your value' : 'Value'}
                readOnly={readOnly && !row.secret}
                className="flex-1"
              />
            )}
            {needsValue && (
              <AlertTriangle size={11} className="flex-shrink-0 text-warning" aria-hidden />
            )}
            {!row.secret && row.localValue != null && row.localValue !== row.value && (
              <button
                type="button"
                onClick={() => patch(row.id, { localValue: null })}
                title={`Your value on this device overrides the shared value: ${row.localValue}. Click to use the shared value.`}
                className="rounded px-1 py-0.5 text-[10px] text-text-muted hover:bg-bg hover:text-text"
              >
                Reset to default
              </button>
            )}
            {allowSecret && (
              <>
                <button
                  type="button"
                  onClick={() => toggleReveal(row.id)}
                  disabled={!row.secret}
                  title={masked ? 'Reveal value' : 'Hide value'}
                  aria-label={masked ? 'Reveal value' : 'Hide value'}
                  className="rounded p-1 text-text-muted hover:bg-bg hover:text-text disabled:opacity-0"
                >
                  {masked ? <Eye size={11} /> : <EyeOff size={11} />}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => remove(row.id)}
              disabled={isLast || readOnly}
              title="Remove"
              className="rounded p-1 text-text-muted opacity-0 hover:bg-bg hover:text-error group-hover:opacity-100 disabled:opacity-0"
            >
              <Trash2 size={11} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
