// Small inline editor for `{{var}}` references — replaces the read-only
// hover tooltip with a one-field popup so users can update a variable's value
// from where it's used (URL, headers, query params, body). Saves to the scope
// the variable was resolved from (globals / env / collection), or to the
// active environment when the variable is unresolved (creates a new entry).

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { X, AlertCircle, CheckCircle2, Eye, EyeOff, Loader2 } from 'lucide-react';

import { Input } from './Input';
import {
  useSetGlobal,
  useUpdateCollection,
  useUpdateEnvironment,
} from '@/hooks/useData';
import {
  useVariables,
  type VarInfo,
  type VarScope,
} from '@/lib/variables-context';
import { isDynamicVariable, resolveDynamicVariable } from '@/lib/variables';
import { cn } from '@/lib/util';
import { voltApi } from '@/lib/volt-api';

type VarRow = { key: string; value: string; secret?: boolean; enabled?: boolean };

// Every popup save goes through this chain so two quick edits (e.g. var A,
// then var B in the same environment) never race: each write re-reads the
// scope's variable list after the previous write has landed.
let saveChain: Promise<unknown> = Promise.resolve();

const AUTOSAVE_DELAY_MS = 500;

interface Props {
  name: string;
  /** Called when the editor finishes (saved or cancelled). */
  onClose: () => void;
  /** Optional className for the outer card. */
  className?: string;
}

/**
 * Stand-alone editor body. Render this inside any positioning wrapper
 * (Radix Popover content, an absolutely-positioned div over CodeMirror, …).
 * The component handles its own focus, save state, and persistence.
 */
export function VarEditor({ name, onClose, className }: Props) {
  const ctx = useVariables();
  const info = ctx?.vars.get(name);

  // Postman-style dynamic variables ({{$guid}}, {{$timestamp}}, …) are
  // generated per send and can't be edited — show a sample value instead.
  if (!info && isDynamicVariable(name)) {
    return (
      <DynamicVarPreview key={name} name={name} onClose={onClose} className={className} />
    );
  }
  // `key` matters: the popup stays mounted while the pointer moves from one
  // {{var}} to the next, and without a remount the input would keep the first
  // variable's value.
  return (
    <VarEditorBody key={name} name={name} info={info} onClose={onClose} className={className} />
  );
}

function DynamicVarPreview({ name, onClose, className }: Props) {
  const [sample] = useState(() => resolveDynamicVariable(name) ?? '');
  return (
    <div
      className={cn(
        'flex w-72 flex-col gap-2 rounded-md border border-border bg-bg-elevated p-2 shadow-xl',
        className,
      )}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onMouseMove={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-13 font-semibold text-accent" title={name}>
          {name}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-text-muted hover:bg-bg hover:text-text"
          aria-label="Close"
        >
          <X size={12} />
        </button>
      </div>
      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-text-muted">
        <span>In</span>
        <span className="rounded-sm bg-bg px-1.5 py-0.5 font-semibold text-text">Dynamic</span>
      </div>
      <div className="truncate font-mono text-13 text-text" title={sample}>
        {sample}
      </div>
      <span className="text-[10px] text-text-muted">
        Generated fresh on every send — example value shown.
      </span>
    </div>
  );
}

function VarEditorBody({
  name,
  info,
  onClose,
  className,
}: Props & { info: VarInfo | undefined }) {
  const ctx = useVariables();

  // Decide where to save. If the variable was resolved, write to that scope;
  // otherwise default to the active environment (or globals if no env active).
  const target: { scope: VarScope; scopeId: string | null; scopeName: string } =
    info
      ? { scope: info.scope, scopeId: info.scopeId, scopeName: info.scopeName }
      : ctx?.activeEnvId
        ? { scope: 'env', scopeId: ctx.activeEnvId, scopeName: ctx.activeEnvName ?? 'Environment' }
        : { scope: 'globals', scopeId: null, scopeName: 'Globals' };

  const [value, setValue] = useState(info?.value ?? '');
  // Secret variables start masked (Postman parity); the eye toggles.
  const [reveal, setReveal] = useState(!info?.secret);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const inputRef = useRef<HTMLInputElement>(null);
  const hasSelectedRef = useRef(false);

  const qc = useQueryClient();
  const setGlobal = useSetGlobal();
  const updateEnv = useUpdateEnvironment();
  const updateCol = useUpdateCollection();
  const workspaceId = ctx?.workspaceId ?? null;

  const mountedRef = useRef(true);
  const timerRef = useRef<number | null>(null);
  const lastSavedRef = useRef(info?.value ?? '');
  const valueRef = useRef(value);
  valueRef.current = value;

  async function write(v: string) {
    if (target.scope === 'globals') {
      // F3-01: this device's value in this workspace (never synced).
      await setGlobal.mutateAsync({ key: name, value: v, workspaceId });
    } else if (target.scope === 'env' && target.scopeId && workspaceId) {
      // Fresh read, not the render-time cache: a save that just landed may
      // not have refetched yet, and writing a stale list would undo it.
      const envs = await qc.fetchQuery({
        queryKey: ['environments', workspaceId],
        queryFn: () => voltApi['env:list']({ workspaceId }),
        staleTime: 0,
      });
      const env = envs?.find((e) => e.id === target.scopeId);
      const current = (env?.variables ?? []) as VarRow[];
      await updateEnv.mutateAsync({ id: target.scopeId, variables: upsertVar(current, name, v) });
    } else if (target.scope === 'collection' && target.scopeId && workspaceId) {
      const cols = await qc.fetchQuery({
        queryKey: ['collections', workspaceId],
        queryFn: () => voltApi['collection:list']({ workspaceId }),
        staleTime: 0,
      });
      const col = cols?.find((c) => c.id === target.scopeId);
      const current = ((col as { variables?: VarRow[] } | undefined)?.variables ?? []) as VarRow[];
      await updateCol.mutateAsync({ id: target.scopeId, variables: upsertVar(current, name, v) });
    }
  }

  function save(v: string): Promise<void> {
    if (v === lastSavedRef.current) return Promise.resolve();
    lastSavedRef.current = v;
    if (mountedRef.current) {
      setError(null);
      setStatus('saving');
    }
    const run = () => write(v);
    const p = saveChain.then(run, run).then(
      () => {
        if (mountedRef.current && valueRef.current === v) setStatus('saved');
      },
      (e: unknown) => {
        // Let the next keystroke retry the same value.
        lastSavedRef.current = '\u0000unsaved';
        if (mountedRef.current) {
          setError(e instanceof Error ? e.message : String(e));
          setStatus('idle');
        }
      },
    );
    saveChain = p;
    return p;
  }

  // Latest `save` for the unmount flush below (its closure must see the
  // current target/scope, not the first render's).
  const saveRef = useRef(save);
  saveRef.current = save;

  function flush() {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    return saveRef.current(valueRef.current);
  }

  function onValueChange(v: string) {
    setValue(v);
    setStatus('idle');
    if (timerRef.current != null) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void saveRef.current(valueRef.current);
    }, AUTOSAVE_DELAY_MS);
  }

  // The popup unmounts when the pointer leaves or moves to another variable;
  // write any edit still waiting on the debounce instead of dropping it.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current != null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
        void saveRef.current(valueRef.current);
      }
    };
  }, []);

  return (
    <div
      className={cn(
        'flex w-72 flex-col gap-2 rounded-md border border-border bg-bg-elevated p-2 shadow-xl',
        className,
      )}
      // Stop synthetic events from bubbling through the React tree to a
      // portaled-popup's ancestor (the URL input wrapper would otherwise
      // refocus on click and yank focus out of this editor).
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onMouseMove={(e) => e.stopPropagation()}
    >
      {/* Header — variable name + scope chip. */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-mono text-13 font-semibold text-accent" title={name}>
            {name}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-0.5 text-text-muted hover:bg-bg hover:text-text"
          aria-label="Close"
        >
          <X size={12} />
        </button>
      </div>

      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-text-muted">
        <span>{info ? 'In' : 'Save to'}</span>
        <span className="rounded-sm bg-bg px-1.5 py-0.5 font-semibold text-text">
          {target.scopeName}
        </span>
        {!info && <span className="text-text-muted">(new)</span>}
      </div>

      {/* Value input. Select-all on first focus so click-to-replace feels
          snappy; subsequent focuses behave normally. */}
      <Input
        ref={inputRef}
        type={reveal ? 'text' : 'password'}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onFocus={() => {
          if (!hasSelectedRef.current) {
            hasSelectedRef.current = true;
            inputRef.current?.select();
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            // Changes save automatically; both keys just write anything still
            // pending and close.
            e.preventDefault();
            void flush();
            onClose();
          }
          // Don't let the parent input/editor see the keystrokes.
          e.stopPropagation();
        }}
        placeholder="value"
        className="text-13"
      />

      {error && (
        <div className="flex items-start gap-1 text-[11px] text-error">
          <AlertCircle size={12} className="mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1 text-[10px] text-text-muted">
          {info?.secret && (
            <button
              type="button"
              onClick={() => setReveal((r) => !r)}
              className="rounded p-0.5 hover:bg-bg hover:text-text"
              title={reveal ? 'Hide value' : 'Reveal secret'}
              aria-label={reveal ? 'Hide value' : 'Reveal secret'}
            >
              {reveal ? <EyeOff size={11} /> : <Eye size={11} />}
            </button>
          )}
          Saves automatically · ⏎ / Esc to close
        </span>
        <span
          className={cn(
            'flex items-center gap-1 text-[10px] transition-opacity',
            status === 'idle' ? 'opacity-0' : 'opacity-100',
            status === 'saved' ? 'text-success' : 'text-text-muted',
          )}
          aria-live="polite"
        >
          {status === 'saving' && (
            <>
              <Loader2 size={11} className="animate-spin" /> Saving…
            </>
          )}
          {status === 'saved' && (
            <>
              <CheckCircle2 size={11} /> Saved
            </>
          )}
        </span>
      </div>
    </div>
  );
}

function upsertVar(
  list: Array<{ key: string; value: string; secret?: boolean; enabled?: boolean; localValue?: string | null }>,
  key: string,
  value: string,
) {
  // Update the LAST matching row: with duplicate keys the last one wins at
  // resolve time, so that's the one the user sees in {{key}}.
  let idx = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]!.key === key) {
      idx = i;
      break;
    }
  }
  if (idx === -1) return [...list, { key, value }];
  const next = list.slice();
  // Saving from the popup re-enables a row the user had unchecked; otherwise
  // the edit would be invisible in {{key}} substitution.
  // F1-04: a secret's value stays on this device (main keeps the shared value
  // ""); a plain value is shared and replaces this device's override.
  next[idx] = next[idx]!.secret
    ? { ...next[idx]!, localValue: value, enabled: true }
    : { ...next[idx]!, value, localValue: null, enabled: true };
  return next;
}

// Re-export for convenience so callers don't need to import the type from
// the context file separately.
export type { VarInfo };
