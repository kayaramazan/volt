import { Check, Plus, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import { HeaderKeyInput } from '@/components/ui/HeaderKeyInput';
import { HighlightedInput } from '@/components/ui/HighlightedInput';
import { cn, rowId } from '@/lib/util';
import { useReadOnlyContext } from '@/lib/readonly';

export interface KeyValueRow {
  id: string;
  key: string;
  value: string;
  enabled?: boolean;
  description?: string;
  /** form-data only: file rows carry an absolute path in `value`. */
  kind?: 'text' | 'file';
}

type RowPatch = (patch: Partial<KeyValueRow>) => void;

interface Props {
  rows: KeyValueRow[];
  onChange: (rows: KeyValueRow[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  /** View only: no add/delete/enable; values stay selectable and copyable. */
  readOnly?: boolean;
  /** When set, the key column autocompletes from common HTTP headers. */
  suggest?: 'headers';
  /** Replace the value cell for a row (return null to keep the default input). */
  renderValue?: (row: KeyValueRow, patch: RowPatch) => ReactNode | null;
  /** Extra per-row controls rendered between the value cell and the delete button. */
  renderRowExtra?: (row: KeyValueRow, patch: RowPatch) => ReactNode;
}

/**
 * Key/value list for headers, query params, form bodies and metadata. Each
 * entry is one rounded field (key | value) with a checkbox to switch it off
 * and a remove button on hover. The last row is always an empty "add" row:
 * typing into it turns it into an entry and a new add row appears.
 */
export function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder = 'Key',
  valuePlaceholder = 'Value',
  readOnly: readOnlyProp = false,
  suggest,
  renderValue,
  renderRowExtra,
}: Props) {
  // F1-02: also read-only inside a view-only workspace editor.
  const ctxReadOnly = useReadOnlyContext();
  const readOnly = readOnlyProp || ctxReadOnly;
  const KeyComponent = suggest === 'headers' && !readOnly ? HeaderKeyInput : HighlightedInput;
  // Ensure there's always a trailing empty row to type into.
  const [internalRows, setInternalRows] = useState<KeyValueRow[]>(() => withEmptyTail(rows));

  // Sync prop changes (e.g. from external load)
  useEffect(() => {
    setInternalRows(withEmptyTail(rows));
  }, [rows]);

  function setRows(next: KeyValueRow[]) {
    const cleaned = withEmptyTail(next);
    setInternalRows(cleaned);
    // Strip the trailing empty row from the value emitted
    onChange(stripEmptyTail(cleaned));
  }

  function patch(id: string, patch: Partial<KeyValueRow>) {
    setRows(internalRows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function remove(id: string) {
    setRows(internalRows.filter((r) => r.id !== id));
  }

  // Read-only: no trailing "add" row.
  const shownRows = readOnly ? rows : internalRows;

  return (
    <div className="flex flex-col gap-1.5 p-2">
      {shownRows.map((row, i) => {
        const isEmpty = !row.key && !row.value;
        // The trailing empty row is the "add" row, not an entry yet.
        const isAdd = !readOnly && isEmpty && i === shownRows.length - 1;
        const enabled = row.enabled !== false;
        const rowPatch: RowPatch = (p) => patch(row.id, p);
        const customValue = renderValue ? renderValue(row, rowPatch) : null;
        const label = row.key || keyPlaceholder;
        return (
          <div key={row.id} className="group flex items-center gap-2">
            {isAdd ? (
              <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center text-text-muted/70" aria-hidden>
                <Plus size={13} />
              </span>
            ) : (
              <button
                type="button"
                role="checkbox"
                aria-checked={enabled}
                aria-label={`Send ${label}`}
                title={enabled ? 'On: sent with the request' : 'Off: kept but not sent'}
                disabled={readOnly}
                onClick={() => patch(row.id, { enabled: !enabled })}
                className={cn(
                  'flex h-4 w-4 flex-shrink-0 items-center justify-center rounded border outline-none transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-accent/50 disabled:cursor-default disabled:opacity-60',
                  enabled ? 'border-accent bg-accent text-bg' : 'border-border bg-bg-elevated hover:border-text-muted',
                )}
              >
                {enabled && <Check size={11} strokeWidth={3} aria-hidden />}
              </button>
            )}
            <div
              className={cn(
                'flex min-w-0 flex-1 items-center rounded-md border transition-colors',
                'focus-within:border-accent/70 focus-within:ring-1 focus-within:ring-accent/30',
                isAdd
                  ? 'border-dashed border-border bg-transparent hover:border-text-muted/60'
                  : 'border-border bg-bg-elevated/60 hover:border-text-muted/40',
                !enabled && 'opacity-50',
              )}
            >
              <KeyComponent
                flat
                value={row.key}
                onChange={(e) => patch(row.id, { key: e.target.value })}
                placeholder={keyPlaceholder}
                aria-label={keyPlaceholder}
                className="min-w-0 flex-[2] focus-within:bg-transparent"
                {...(readOnly ? { readOnly: true } : {})}
              />
              <span className="h-4 w-px flex-shrink-0 bg-border" aria-hidden />
              {customValue ? (
                <div className="flex min-w-0 flex-[3] items-center">{customValue}</div>
              ) : (
                <HighlightedInput
                  flat
                  value={row.value}
                  onChange={(e) => patch(row.id, { value: e.target.value })}
                  placeholder={valuePlaceholder}
                  aria-label={`${valuePlaceholder} of ${label}`}
                  className="min-w-0 flex-[3] focus-within:bg-transparent"
                  readOnly={readOnly}
                />
              )}
              {renderRowExtra?.(row, rowPatch)}
            </div>
            <button
              type="button"
              onClick={() => remove(row.id)}
              disabled={isAdd || readOnly}
              aria-label={`Remove ${label}`}
              title="Remove"
              className={cn(
                'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-text-muted outline-none transition-opacity',
                'hover:bg-error/10 hover:text-error focus-visible:opacity-100 focus-visible:ring-1 focus-visible:ring-accent',
                isAdd || readOnly ? 'invisible' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
              )}
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function withEmptyTail(rows: KeyValueRow[]): KeyValueRow[] {
  const last = rows[rows.length - 1];
  if (!last || last.key || last.value) {
    return [...rows, { id: rowId('kv'), key: '', value: '', enabled: true }];
  }
  return rows;
}

function stripEmptyTail(rows: KeyValueRow[]): KeyValueRow[] {
  if (rows.length === 0) return rows;
  const last = rows[rows.length - 1];
  if (last && !last.key && !last.value) {
    return rows.slice(0, -1);
  }
  return rows;
}
