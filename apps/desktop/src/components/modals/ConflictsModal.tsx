// Conflict-resolution panel. Lists every active entry in the local
// conflict_log for the current workspace — i.e. local edits that got
// overwritten by a pulled change. The user can either:
//   • Restore mine — re-apply the captured previousState locally so the
//     next push sends it back to the server.
//   • Dismiss — accept the teammate's version and drop the log row.
// Both close the banner once no active conflicts remain.

import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, RotateCcw, X } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { CodeEditor } from '@/components/request/CodeEditor';
import {
  useConflicts,
  useDismissConflict,
  useRestoreConflict,
} from '@/hooks/useData';
import { useModals } from '@/stores/modals';
import { formatRelativeTime, cn } from '@/lib/util';
import { conflictLabel } from '@/components/conflict/ConflictBanner';
import { useChain } from '@/stores/chain';
import { toast } from '@/stores/toasts';
import { CONFLICT_TOOLTIPS, conflictItemLine, conflictMode, conflictsDescription } from '@/lib/conflict-copy';
import { groupLabels, mergeRecordLabel, mergeReplacedGroups, stripMergeKeys } from '@/lib/change-history';

const LABELLED_TABLES = new Set(['chain_board', 'globals']);

interface ConflictRow {
  id: string;
  workspaceId: string;
  table: 'collection' | 'request' | 'environment' | 'globals' | 'chain_board';
  rowId: string;
  previousState: unknown;
  overwrittenByName: string;
  overwrittenByUserId: string;
  overwrittenAt: number;
  dismissedAt: number | null;
}

export function ConflictsModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'conflicts';
  const workspaceId = current.kind === 'conflicts' ? current.workspaceId : null;
  const { data, isLoading } = useConflicts(workspaceId);
  const restore = useRestoreConflict();
  const dismiss = useDismissConflict();
  const conflicts = (data ?? []) as ConflictRow[];
  const description = conflictsDescription(
    conflicts.map((c) => conflictMode(mergeReplacedGroups(c.previousState))),
  );

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => !v && close()}
      title="Resolve conflicts"
      description={description}
      className="max-w-3xl"
    >
      {isLoading ? (
        <p className="px-3 py-6 text-center text-xs text-text-muted">Loading…</p>
      ) : conflicts.length === 0 ? (
        <div className="rounded border border-success/30 bg-success/5 px-3 py-6 text-center text-xs text-success">
          No active conflicts. You're all caught up.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="text-[11px] text-text-muted">
            {conflicts.length} unresolved conflict{conflicts.length === 1 ? '' : 's'}.
          </div>
          {conflicts.map((c) => (
            <ConflictRowView
              key={c.id}
              conflict={c}
              restoring={restore.isPending}
              dismissing={dismiss.isPending}
              onRestore={() =>
                restore.mutate(
                  { id: c.id },
                  {
                    onSuccess: (r) => {
                      if (!r.ok || c.table !== 'chain_board') return;
                      // F3-02: toast, and an open board re-renders with the restored version.
                      toast.success(`${conflictLabel(c)} restored.`);
                      void useChain.getState().refreshList(c.workspaceId).catch(() => undefined);
                    },
                  },
                )
              }
              onDismiss={() => dismiss.mutate({ id: c.id })}
            />
          ))}
        </div>
      )}
    </Dialog>
  );
}

function ConflictRowView({
  conflict,
  restoring,
  dismissing,
  onRestore,
  onDismiss,
}: {
  conflict: ConflictRow;
  restoring: boolean;
  dismissing: boolean;
  onRestore: () => void;
  onDismiss: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  // F4-04: a merge overlap record holds the teammate's value our newer edit replaced.
  const replaced = mergeReplacedGroups(conflict.previousState);
  const prevName = replaced ? mergeRecordLabel(conflict.previousState) : nameFromState(conflict.previousState);
  const prevJson = useStableJson(
    replaced ? stripMergeKeys(conflict.previousState as Record<string, unknown>) : conflict.previousState,
  );

  return (
    <div className="rounded border border-border bg-bg-elevated">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-bg"
      >
        {expanded ? (
          <ChevronDown size={12} className="flex-shrink-0 text-text-muted" />
        ) : (
          <ChevronRight size={12} className="flex-shrink-0 text-text-muted" />
        )}
        <AlertTriangle size={12} className="flex-shrink-0 text-warning" />
        {/* F3 tables carry their own label ("Chain '<name>'", "Globals"): no raw table name or row id. */}
        {!LABELLED_TABLES.has(conflict.table) && (
          <span className="font-mono text-[10px] uppercase text-text-muted">{conflict.table}</span>
        )}
        <span className="flex-1 truncate text-text">
          {LABELLED_TABLES.has(conflict.table)
            ? conflictLabel(conflict)
            : (prevName ?? <span className="font-mono">{conflict.rowId.slice(0, 8)}…</span>)}
        </span>
        <span className="text-[11px] text-text-muted">
          {conflict.overwrittenByName && (
            <>
              by <span className="text-text">{conflict.overwrittenByName}</span>{' '}
            </>
          )}
          {formatRelativeTime(new Date(conflict.overwrittenAt).toISOString())}
        </span>
      </button>

      <p className="px-3 pb-2 pl-8 text-[11px] text-text-muted">
        {conflictItemLine(conflictMode(replaced), conflict.overwrittenByName)}
      </p>

      {expanded && (
        <div className="border-t border-border p-2">
          <p className="mb-1 text-[11px] text-text-muted">
            {replaced
              ? `${conflict.overwrittenByName || 'A teammate'}'s ${groupLabels(replaced)} (replaced by your newer edit):`
              : 'Your version (before the overwrite):'}
          </p>
          <div className={cn('flex min-h-[8rem] flex-col rounded border border-border')}>
            <CodeEditor value={prevJson} language="json" readOnly className="min-h-[8rem]" />
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-1 border-t border-border px-2 py-1.5">
        <Button
          size="sm"
          variant="ghost"
          disabled={dismissing}
          onClick={onDismiss}
          title={CONFLICT_TOOLTIPS.dismiss}
        >
          <X size={11} /> Dismiss
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={restoring}
          onClick={onRestore}
          title={replaced ? CONFLICT_TOOLTIPS.theirs(conflict.overwrittenByName) : CONFLICT_TOOLTIPS.mine}
        >
          {restoring ? (
            <Loader2 size={11} className="animate-spin" />
          ) : (
            <RotateCcw size={11} />
          )}
          {replaced ? 'Restore theirs' : 'Restore mine'}
        </Button>
      </div>
    </div>
  );
}

function nameFromState(state: unknown): string | null {
  if (state && typeof state === 'object' && 'name' in state) {
    const n = (state as { name?: unknown }).name;
    if (typeof n === 'string' && n.length > 0) return n;
  }
  return null;
}

function useStableJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
