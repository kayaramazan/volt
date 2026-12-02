// "Request" section of the chain node inspector: view and edit the params,
// headers and body this node sends, and see exactly what the last run sent.
//
// Edits are chain-only: they are stored on the board node as overrides, one
// per field. A field without an override uses the saved request (and keeps
// following later edits to it). "Save to request" promotes an override to the
// saved request; "Reset" drops it.

import { useMemo, useState } from 'react';
import { AlertTriangle, Loader2, PenLine } from 'lucide-react';

import { BodyEditor, type Body } from '@/components/request/BodyEditor';
import { CodeEditor } from '@/components/request/CodeEditor';
import { KeyValueEditor, type KeyValueRow } from '@/components/request/KeyValueEditor';
import {
  buildUrlFromParams,
  collectColChain,
  mergeUrlQueryIntoRows,
} from '@/components/request/RequestEditor';
import { Button } from '@/components/ui/Button';
import {
  useActiveEnv,
  useCollections,
  useEnvironments,
  useGlobals,
  useRequest,
  useUpdateRequest,
  useWorkspaces,
} from '@/hooks/useData';
import { useWorkspaceReadOnly } from '@/hooks/useReadOnly';
import { isTeamWorkspace, literalHeaderSecrets, sharedSecretWarning } from '@/lib/auth-shared-secrets';
import { VariablesProvider } from '@/lib/variables-context';
import { buildVariableMap, type ScopeCollection } from '@/lib/variables';
import { cn, methodColorClass } from '@/lib/util';
import type {
  NodeOverrides,
  OverrideField,
  OverrideRow,
  SentRequest,
} from '@/lib/chain/types';

import { Section, SegmentedTabs } from './inspector-ui';

type Tab = 'params' | 'headers' | 'body' | 'sent';

/** Last tab picked, so moving between nodes keeps the same view. */
let lastTab: Tab = 'params';

const FIELD_OF: Record<Exclude<Tab, 'sent'>, OverrideField> = {
  params: 'queryParams',
  headers: 'headers',
  body: 'body',
};

interface Values {
  queryParams: KeyValueRow[];
  headers: KeyValueRow[];
  body: Body;
}

type SavedRow = {
  url: string;
  queryParams?: unknown;
  headers?: unknown;
  body?: unknown;
  collectionId?: string | null;
};

function fromSaved(saved: SavedRow): Values {
  return {
    queryParams: mergeUrlQueryIntoRows(saved.url, (saved.queryParams as KeyValueRow[]) ?? []),
    headers: (saved.headers as KeyValueRow[]) ?? [],
    body: (saved.body as Body) ?? { type: 'none' },
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function RequestDataSection({
  requestId,
  workspaceId,
  overrides,
  onChangeOverrides,
  sent,
  disabled,
}: {
  requestId: string;
  workspaceId: string;
  overrides: NodeOverrides | undefined;
  onChangeOverrides: (next: NodeOverrides | undefined) => void;
  sent: SentRequest | undefined;
  disabled: boolean;
}) {
  const { data: saved } = useRequest(requestId);
  const updateRequest = useUpdateRequest();
  const [tab, setTabState] = useState<Tab>(lastTab === 'sent' && !sent ? 'params' : lastTab);
  const setTab = (t: Tab) => {
    lastTab = t;
    setTabState(t);
  };
  const activeTab: Tab = tab === 'sent' && !sent ? 'params' : tab;

  const savedValues = useMemo(() => (saved ? fromSaved(saved as SavedRow) : null), [saved]);
  // F3-02: chain boards sync in team workspaces, so typed-in credentials in a
  // header override reach every member: same warning as the auth editor.
  const { data: workspaces } = useWorkspaces();
  const readOnly = useWorkspaceReadOnly(workspaceId);
  const sharedWarning =
    !readOnly && isTeamWorkspace(workspaces, workspaceId)
      ? sharedSecretWarning(literalHeaderSecrets(overrides?.headers))
      : null;
  const values: Values | null = savedValues && {
    queryParams: (overrides?.queryParams as KeyValueRow[] | undefined) ?? savedValues.queryParams,
    headers: (overrides?.headers as KeyValueRow[] | undefined) ?? savedValues.headers,
    body: (overrides?.body as Body | undefined) ?? savedValues.body,
  };
  const isOverridden = (f: OverrideField) => overrides?.[f] !== undefined;

  /** Set one field's chain-only value; matching the saved request clears it. */
  const setField = (field: OverrideField, value: unknown) => {
    const next: NodeOverrides = { ...overrides };
    if (savedValues && same(value, savedValues[field])) delete next[field];
    else (next as Record<string, unknown>)[field] = value;
    onChangeOverrides(Object.keys(next).length ? next : undefined);
  };
  const resetField = (field: OverrideField) => {
    const next: NodeOverrides = { ...overrides };
    delete next[field];
    onChangeOverrides(Object.keys(next).length ? next : undefined);
  };
  const saveFieldToRequest = async (field: OverrideField) => {
    const value = overrides?.[field];
    if (value === undefined || !saved) return;
    const patch: Record<string, unknown> = { id: requestId, [field]: value };
    if (field === 'queryParams')
      patch.url = buildUrlFromParams((saved as SavedRow).url, value as OverrideRow[]);
    if (field === 'body') patch.bodyType = (value as Body).type;
    await updateRequest.mutateAsync(patch as { id: string });
    resetField(field);
  };

  // ── Variables, so {{vars}} highlight and hover like in the editor ─────
  const { data: globals } = useGlobals();
  const { data: environments } = useEnvironments(workspaceId);
  const { data: activeEnv } = useActiveEnv(workspaceId);
  const { data: collections } = useCollections(workspaceId);
  const collectionId = (saved as SavedRow | undefined)?.collectionId ?? null;
  const env = environments?.find((e) => e.id === activeEnv?.environmentId) ?? null;
  const vars = useMemo(() => {
    const chain = collectionId
      ? (collectColChain(collectionId, collections ?? []) as ScopeCollection[])
      : [];
    return buildVariableMap(globals, env, chain);
  }, [globals, env, collections, collectionId]);

  const enabledCount = (rows: KeyValueRow[] | undefined) =>
    (rows ?? []).filter((r) => r.enabled !== false && (r.key || r.value)).length;

  const tabs: Array<{ value: Tab; label: React.ReactNode }> = [
    {
      value: 'params',
      label: (
        <TabLabel
          text="Params"
          count={enabledCount(values?.queryParams)}
          custom={isOverridden('queryParams')}
        />
      ),
    },
    {
      value: 'headers',
      label: (
        <TabLabel
          text="Headers"
          count={enabledCount(values?.headers)}
          custom={isOverridden('headers')}
        />
      ),
    },
    {
      value: 'body',
      label: (
        <TabLabel
          text="Body"
          dot={!!values && values.body.type !== 'none'}
          custom={isOverridden('body')}
        />
      ),
    },
  ];
  if (sent) tabs.push({ value: 'sent', label: 'Sent' });

  const field = activeTab === 'sent' ? null : FIELD_OF[activeTab];

  return (
    <Section title="Request" aside={<SegmentedTabs tabs={tabs} value={activeTab} onChange={setTab} />}>
      {activeTab === 'sent' && sent ? (
        <SentView sent={sent} />
      ) : !values || !field ? (
        <p className="flex items-center gap-1.5 text-xs text-text-muted">
          <Loader2 size={12} className="animate-spin" /> Loading request…
        </p>
      ) : (
        <VariablesProvider
          value={{
            vars,
            workspaceId,
            activeEnvId: activeEnv?.environmentId ?? null,
            activeEnvName: env?.name ?? null,
          }}
        >
          <fieldset
            disabled={disabled}
            aria-disabled={disabled}
            className={cn('min-w-0', disabled && 'pointer-events-none opacity-60')}
          >
            {activeTab === 'params' && (
              <div className="max-h-64 overflow-y-auto rounded-md border border-border">
                <KeyValueEditor
                  rows={values.queryParams}
                  onChange={(rows) => setField('queryParams', rows)}
                  keyPlaceholder="Param"
                  valuePlaceholder="Value"
                  readOnly={disabled}
                />
              </div>
            )}
            {activeTab === 'headers' && (
              <div className="max-h-64 overflow-y-auto rounded-md border border-border">
                <KeyValueEditor
                  rows={values.headers}
                  onChange={(rows) => setField('headers', rows)}
                  keyPlaceholder="Header"
                  valuePlaceholder="Value"
                  suggest="headers"
                  readOnly={disabled}
                />
              </div>
            )}
            {activeTab === 'headers' && sharedWarning && (
              <p role="status" className="mt-1 flex items-start gap-1 text-[11px] text-warning">
                <AlertTriangle size={12} className="mt-px shrink-0" />
                <span>{sharedWarning}</span>
              </p>
            )}
            {activeTab === 'body' && (
              <div
                className={cn(
                  'overflow-hidden rounded-md border border-border',
                  values.body.type === 'none' ? 'h-24' : 'h-72',
                )}
              >
                <BodyEditor body={values.body} onChange={(body) => setField('body', body)} />
              </div>
            )}

            {isOverridden(field) ? (
              <div className="mt-1.5 flex items-center gap-1">
                <span className="flex min-w-0 flex-1 items-center gap-1 text-[10px] text-accent">
                  <PenLine size={10} className="flex-shrink-0" />
                  <span className="truncate">Customized for this chain</span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-[11px]"
                  onClick={() => resetField(field)}
                  title="Drop this chain's version and use the saved request again"
                >
                  Reset
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-[11px]"
                  disabled={updateRequest.isPending}
                  onClick={() => void saveFieldToRequest(field)}
                  title="Write this version to the saved request (used everywhere)"
                >
                  Save to request
                </Button>
              </div>
            ) : (
              <p className="mt-1.5 text-[10px] text-text-muted">
                Using the saved request. Edits here apply to this chain only.
              </p>
            )}
          </fieldset>
        </VariablesProvider>
      )}
    </Section>
  );
}

function TabLabel({
  text,
  count,
  dot,
  custom,
}: {
  text: string;
  count?: number;
  dot?: boolean;
  custom?: boolean;
}) {
  return (
    <span className="inline-flex items-center">
      {text}
      {!!count && <span className="ml-1 text-text-muted">{count}</span>}
      {dot && !custom && <span className="ml-1 text-[9px] text-accent">●</span>}
      {custom && (
        <span title="Customized for this chain" className="ml-1 inline-flex">
          <PenLine size={9} className="text-accent" />
        </span>
      )}
    </span>
  );
}

// ─── What the last run sent ─────────────────────────────────

function SentView({ sent }: { sent: SentRequest }) {
  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-text-muted">
        {sent.dispatched
          ? 'Exactly what the last run sent: variables resolved, auth and pre-request script applied.'
          : 'Resolved by the last run, which stopped before sending (pre-request script not applied).'}
      </p>

      <div className="break-all rounded-md bg-bg-elevated px-2 py-1.5 font-mono text-[11px]">
        <span className={cn('mr-1.5 font-bold', methodColorClass(sent.method))}>
          {sent.method}
        </span>
        <span className="text-text">{sent.url}</span>
      </div>

      <div>
        <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Headers ({sent.headers.length})
        </h4>
        {sent.headers.length === 0 ? (
          <p className="text-[11px] text-text-muted">No headers.</p>
        ) : (
          <dl className="max-h-48 space-y-1 overflow-auto font-mono text-[11px]">
            {sent.headers.map(([k, v], i) => (
              <div key={i} className="flex gap-2">
                <dt className="flex-shrink-0 text-text-muted">{k}:</dt>
                <dd className="min-w-0 break-all text-text">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div>
        <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
          Body
        </h4>
        <SentBody body={sent.body} />
      </div>
    </div>
  );
}

function SentBody({ body }: { body: SentRequest['body'] }) {
  const raw = body.type === 'raw' ? body.content : null;
  const pretty = useMemo(() => {
    if (raw == null) return null;
    try {
      return { text: JSON.stringify(JSON.parse(raw), null, 2), json: true };
    } catch {
      return { text: raw, json: false };
    }
  }, [raw]);

  switch (body.type) {
    case 'none':
      return <p className="text-[11px] text-text-muted">No body.</p>;
    case 'raw':
      if (!body.content) return <p className="text-[11px] text-text-muted">Empty body.</p>;
      return (
        <div className="h-56 overflow-hidden rounded-md border border-border">
          <CodeEditor
            value={pretty!.text}
            language={pretty!.json ? 'json' : 'text'}
            readOnly
            enableVarEditor={false}
          />
        </div>
      );
    case 'urlencoded':
      return <Mono>{body.content || '(empty)'}</Mono>;
    case 'binary':
      return <Mono>File: {body.filePath || '(none)'}</Mono>;
    case 'form':
      return body.fields.length === 0 ? (
        <p className="text-[11px] text-text-muted">No fields.</p>
      ) : (
        <dl className="max-h-48 space-y-1 overflow-auto font-mono text-[11px]">
          {body.fields.map((f, i) => (
            <div key={i} className="flex gap-2">
              <dt className="flex-shrink-0 text-text-muted">{f.key}:</dt>
              <dd className="min-w-0 break-all text-text">
                {f.kind === 'file' ? `📎 ${f.value}` : f.value}
              </dd>
            </div>
          ))}
        </dl>
      );
    case 'graphql':
      return (
        <div className="space-y-1.5">
          {body.operationName && <Mono>operationName: {body.operationName}</Mono>}
          <Mono>{body.query || '(empty query)'}</Mono>
          {body.variables.trim() && <Mono>{body.variables}</Mono>}
        </div>
      );
  }
}

function Mono({ children }: { children: React.ReactNode }) {
  return (
    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-bg-elevated p-2 font-mono text-[11px] text-text">
      {children}
    </pre>
  );
}
