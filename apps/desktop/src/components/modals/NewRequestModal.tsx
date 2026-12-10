import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { CornerDownLeft, FilePlus2, Globe, Hexagon, Network, Radio } from 'lucide-react';

import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { useCreateRequest, useRequests } from '@/hooks/useData';
import { usePlanLimit } from '@/hooks/usePlanLimit';
import { nearLimitText } from '@/lib/plan';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { cn, methodColorClass } from '@/lib/util';

type Kind = 'http' | 'graphql' | 'websocket' | 'grpc';

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

interface KindMeta {
  id: Kind;
  label: string;
  /** One line shown under the picker while this type is selected. */
  sub: string;
  icon: React.ReactNode;
}

const KINDS: KindMeta[] = [
  { id: 'http', label: 'HTTP', sub: 'A REST or plain HTTP call: GET, POST, PUT and the rest.', icon: <Globe size={15} /> },
  { id: 'graphql', label: 'GraphQL', sub: 'A POST with a query and variables, with its own editor.', icon: <Hexagon size={15} /> },
  { id: 'websocket', label: 'WebSocket', sub: 'A live two-way connection, opened in the scratchpad.', icon: <Radio size={15} /> },
  { id: 'grpc', label: 'gRPC', sub: 'A call to a service method, described by a .proto file.', icon: <Network size={15} /> },
];

const FORM_ID = 'new-request-form';
const LABEL = 'mb-1.5 block text-xs font-medium text-text-muted';
/** Fields sit on the dialog surface, so they use the darker page background. */
const FIELD = 'bg-bg';

/** A name for a request nobody named: the last plain path segment, else the host. */
export function nameFromUrl(url: string): string {
  const clean = url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[?#]/)[0] ?? '';
  const [host, ...path] = clean.split('/').filter(Boolean);
  const segment = [...path].reverse().find((p) => !p.includes('{{') && !p.startsWith(':'));
  return segment ?? host ?? '';
}

/**
 * New Request entry-point. The user picks a request kind first (HTTP /
 * GraphQL / WebSocket / gRPC); the form below shows just the inputs that
 * kind needs. WebSocket opens the live scratchpad immediately because Chita
 * doesn't yet have a "saved WS request" type.
 */
export function NewRequestModal() {
  const { current, close, open } = useModals();
  const isOpen = current.kind === 'new-request';
  const collectionId = current.kind === 'new-request' ? current.collectionId : null;

  const { workspaceId, selectRequest } = useSelection();
  const createRequest = useCreateRequest();
  // F8-07: "{used} of {max} requests" near the cap (local count, cached list).
  const requestMax = usePlanLimit(workspaceId, 'requestsPerWorkspace');
  const { data: requests } = useRequests(isOpen && requestMax !== null ? workspaceId : null);
  const nearRequests = isOpen && requests ? nearLimitText('requests', requests.length, requestMax) : null;

  const [kind, setKind] = useState<Kind>('http');
  const [name, setName] = useState('');
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('');

  // The name is optional when the URL can stand in for it.
  const derivedName = nameFromUrl(url);
  const finalName = name.trim() || derivedName;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!workspaceId) return;

    if (kind === 'websocket') {
      // We don't yet persist WS requests — hand the user off to the
      // scratchpad (URL will be re-entered there; non-blocking).
      close();
      open({ kind: 'websocket' });
      return;
    }

    if (!finalName) return;
    const base = {
      workspaceId,
      collectionId,
      name: finalName,
      url: url.trim(),
    } as Parameters<typeof createRequest.mutateAsync>[0];

    // On failure the hook toasts; we get null back and keep the modal open.
    const create = (input: Parameters<typeof createRequest.mutateAsync>[0]) =>
      createRequest.mutateAsync(input).catch(() => null);

    let r;
    if (kind === 'graphql') {
      r = await create({
        ...base,
        method: 'POST',
        // bodyType + body shape are stripped by the create contract's optional
        // partials and passed through to the IPC.
        bodyType: 'graphql',
        body: { type: 'graphql', query: '', variables: '' },
        headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }],
      } as never);
    } else if (kind === 'grpc') {
      // gRPC requests reuse the ApiRequest row: `url` is repurposed as the
      // server address (e.g., "localhost:50051") so it shows up in the tab
      // strip; `method` is a no-op sentinel. The actual call details live
      // in body.* (service, method, message, metadata, proto path).
      r = await create({
        ...base,
        method: 'POST',
        url: url.trim() || 'localhost:50051',
        bodyType: 'grpc',
        body: {
          type: 'grpc',
          address: url.trim() || 'localhost:50051',
          protoPath: '',
          service: '',
          method: '',
          message: '{}',
          metadata: [],
        },
      } as never);
    } else {
      r = await create({
        ...base,
        method,
      });
    }
    if (!r) return;
    selectRequest(r.id);
    reset();
    close();
  }

  function reset() {
    setName('');
    setUrl('');
    setMethod('GET');
    setKind('http');
  }

  const selected = KINDS.find((k) => k.id === kind)!;
  const pickWithArrows = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = KINDS[(KINDS.findIndex((k) => k.id === kind) + step + KINDS.length) % KINDS.length]!;
    setKind(next.id);
    (e.currentTarget.querySelector(`[data-kind="${next.id}"]`) as HTMLElement | null)?.focus();
  };
  const canSubmit = kind === 'websocket' || (!!finalName && !createRequest.isPending);

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => {
        if (!v) {
          reset();
          close();
        }
      }}
      title="New request"
      description="Choose a type and where it points. You can change everything later."
      icon={<FilePlus2 size={17} />}
      className="max-w-xl"
      footer={
        <>
          <span className="flex min-w-0 items-center gap-1.5 truncate text-[11px] text-text-muted">
            {nearRequests ?? (
              <>
                <kbd className="inline-flex h-4 items-center rounded border border-border bg-bg px-1">
                  <CornerDownLeft size={10} aria-hidden />
                </kbd>
                to {kind === 'websocket' ? 'open' : 'create'}
              </>
            )}
          </span>
          <div className="flex flex-shrink-0 gap-2">
            <Button variant="ghost" type="button" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form={FORM_ID} disabled={!canSubmit}>
              {kind === 'websocket' ? 'Open scratchpad' : 'Create request'}
            </Button>
          </div>
        </>
      }
    >
      <form id={FORM_ID} onSubmit={submit} className="space-y-4">
        <div>
          <span id="new-request-type" className={LABEL}>
            Type
          </span>
          <div
            role="radiogroup"
            aria-labelledby="new-request-type"
            onKeyDown={pickWithArrows}
            className="grid grid-cols-4 gap-1 rounded-lg border border-border bg-bg p-1"
          >
            {KINDS.map((k) => {
              const on = kind === k.id;
              return (
                <button
                  key={k.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  tabIndex={on ? 0 : -1}
                  data-kind={k.id}
                  onClick={() => setKind(k.id)}
                  className={cn(
                    'flex h-9 items-center justify-center gap-2 rounded-md border text-13 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-accent',
                    on
                      ? 'border-border bg-bg-elevated font-medium text-text shadow-sm'
                      : 'border-transparent text-text-muted hover:text-text',
                  )}
                >
                  <span className={on ? 'text-accent' : undefined} aria-hidden>
                    {k.icon}
                  </span>
                  {k.label}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-text-muted">{selected.sub}</p>
        </div>

        {kind === 'websocket' ? (
          <div className="rounded-md border border-border bg-bg px-3 py-2.5 text-xs leading-relaxed text-text-muted">
            WebSocket connections open in a scratchpad where you connect, send and watch messages live. They are not
            saved to a collection.
          </div>
        ) : (
          <>
            <div className="flex gap-2">
              {kind === 'http' && (
                <div className="w-28 flex-shrink-0">
                  <label className={LABEL}>Method</label>
                  <Select
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    options={HTTP_METHODS.map((m) => ({
                      value: m,
                      label: m,
                      className: cn('font-mono font-semibold', methodColorClass(m)),
                    }))}
                    className={cn(FIELD, 'font-mono font-semibold', methodColorClass(method))}
                  />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <label htmlFor="new-request-url" className={LABEL}>
                  {kind === 'grpc' ? 'Server address' : kind === 'graphql' ? 'Endpoint URL' : 'URL'}
                </label>
                <Input
                  id="new-request-url"
                  data-autofocus
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className={cn(FIELD, 'font-mono text-xs')}
                  spellCheck={false}
                  placeholder={
                    kind === 'grpc'
                      ? 'localhost:50051'
                      : kind === 'graphql'
                        ? 'https://api.example.com/graphql'
                        : 'https://api.example.com/users'
                  }
                />
              </div>
            </div>

            <div>
              <label htmlFor="new-request-name" className={LABEL}>
                Name
              </label>
              <Input
                id="new-request-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={FIELD}
                placeholder={derivedName || (kind === 'graphql' ? 'List users' : 'Get users')}
              />
              <p className="mt-1.5 text-[11px] text-text-muted">
                {name.trim() || !derivedName ? 'Shown in the sidebar and on the tab.' : `Left empty, it is named "${derivedName}" after the URL.`}
              </p>
            </div>
          </>
        )}
      </form>
    </Dialog>
  );
}
