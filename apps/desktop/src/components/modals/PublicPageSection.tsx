// F6-04 "Public page" section of the collection docs modal (docs/decisions/
// F6-ui.md section 4, F6.md). A lazy chunk: loaded only when the docs modal
// opens for a user who may publish. One list request on mount (<= 50 pages);
// preview, publish, update and unpublish are single requests; no timer, no
// listener. The text to be published stays in main (it runs the secret scan).

import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Lock } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { EntryView } from '@/components/plan/PlanUi';
import { useIsOffline } from '@/hooks/useCollab';
import { useShareUpsell } from '@/hooks/useShare';
import { DOCS_COPY, publishErrorText } from '@/lib/public-docs';
import type { DocsPreviewView, PublishedDoc, ShareResult } from '@/lib/share-types';
import { formatRelativeTime } from '@/lib/util';
import { voltApi } from '@/lib/volt-api';
import { toast } from '@/stores/toasts';

type Phase =
  | { kind: 'loading' }
  | { kind: 'loadError' }
  | { kind: 'idle' }
  | { kind: 'working'; what: 'preview' | 'publish' | 'update' | 'unpublish' }
  | { kind: 'review'; preview: DocsPreviewView; update: boolean }
  | { kind: 'secret'; keys: string[]; update: boolean }
  | { kind: 'confirmUnpublish' };

export default function PublicPageSection({
  workspaceId,
  collectionId,
  publishAllowed,
  planReadOnly,
}: {
  workspaceId: string;
  collectionId: string;
  /** `share.publish`: the plan includes public pages. */
  publishAllowed: boolean;
  planReadOnly: boolean;
}) {
  const offline = useIsOffline();
  const upsell = useShareUpsell(workspaceId, DOCS_COPY.adminNote);
  const [doc, setDoc] = useState<PublishedDoc | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [bodies, setBodies] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // One list request on open, also on a plan without public pages: a page
  // that went offline at a downgrade is still listed, with `offlineReason`.
  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    try {
      const res = (await window.volt.share({ op: 'docs:list', workspaceId })) as ShareResult<PublishedDoc[]>;
      if (!alive.current) return;
      if (!res.ok) {
        setPhase({ kind: 'loadError' });
        return;
      }
      const mine = res.data.find((d) => d.collectionId === collectionId) ?? null;
      setDoc(mine);
      if (mine) setBodies(mine.bodies);
      setPhase({ kind: 'idle' });
    } catch {
      if (alive.current) setPhase({ kind: 'loadError' });
    }
  }, [workspaceId, collectionId]);

  useEffect(() => {
    setDoc(null);
    setError(null);
    setBodies(false);
    void load();
  }, [load]);

  if (!publishAllowed) {
    return (
      <section aria-label={DOCS_COPY.heading} className="mb-3 rounded-md border border-border bg-bg-elevated p-3 text-xs text-text-muted">
        <h3 className="mb-1 text-13 font-medium text-text">{DOCS_COPY.heading}</h3>
        {doc?.offlineReason === 'plan' && (
          <p role="status" className="mb-1 text-error">
            {DOCS_COPY.offlinePlan}
          </p>
        )}
        <p className="flex items-center gap-1.5 text-text">
          <Lock size={12} className="shrink-0" aria-hidden />
          {DOCS_COPY.upsell}
        </p>
        <div className="mt-2">
          <EntryView entry={upsell} />
        </div>
      </section>
    );
  }

  const busy = phase.kind === 'working';
  const blocked = offline || planReadOnly;

  async function preview() {
    setError(null);
    setPhase({ kind: 'working', what: 'preview' });
    try {
      const res = (await window.volt.share({ op: 'docs:preview', workspaceId, collectionId, bodies })) as ShareResult<DocsPreviewView>;
      if (!alive.current) return;
      if (!res.ok) {
        setError(publishErrorText(res.code === 'HAS_SECRET' ? 'ERROR' : res.code));
        setPhase({ kind: 'idle' });
        return;
      }
      setPhase({ kind: 'review', preview: res.data, update: false });
    } catch {
      if (alive.current) {
        setError(publishErrorText('ERROR'));
        setPhase({ kind: 'idle' });
      }
    }
  }

  async function publish(opts: { allowSecret: boolean; update: boolean }) {
    setError(null);
    setPhase({ kind: 'working', what: opts.update ? 'update' : 'publish' });
    try {
      const res = (await window.volt.share({
        op: 'docs:publish',
        workspaceId,
        collectionId,
        bodies,
        allowSecret: opts.allowSecret,
        openAfter: !opts.update,
      })) as ShareResult<PublishedDoc>;
      if (!alive.current) return;
      if (res.ok) {
        setDoc(res.data);
        setPhase({ kind: 'idle' });
        return;
      }
      if (res.code === 'HAS_SECRET') {
        setPhase({ kind: 'secret', keys: res.keys, update: opts.update });
        return;
      }
      setError(publishErrorText(res.code));
      setPhase({ kind: 'idle' });
    } catch {
      if (alive.current) {
        setError(publishErrorText('ERROR'));
        setPhase({ kind: 'idle' });
      }
    }
  }

  async function unpublish() {
    setError(null);
    setPhase({ kind: 'working', what: 'unpublish' });
    try {
      const res = (await window.volt.share({ op: 'docs:unpublish', workspaceId, collectionId })) as ShareResult<unknown>;
      if (!alive.current) return;
      if (res.ok || (!res.ok && res.code === 'NOT_FOUND')) {
        setDoc(null);
        setPhase({ kind: 'idle' });
        return;
      }
      setError(publishErrorText(res.code));
      setPhase({ kind: 'idle' });
    } catch {
      if (alive.current) {
        setError(publishErrorText('ERROR'));
        setPhase({ kind: 'idle' });
      }
    }
  }

  async function copy() {
    if (!doc) return;
    try {
      await navigator.clipboard.writeText(doc.url);
      toast.success(DOCS_COPY.copied);
    } catch {
      toast.error("Couldn't copy the link. Try again.");
    }
  }

  return (
    <section aria-label={DOCS_COPY.heading} className="mb-3 rounded-md border border-border bg-bg-elevated p-3 text-xs">
      <h3 className="mb-1.5 text-13 font-medium text-text">{DOCS_COPY.heading}</h3>

      {phase.kind === 'loading' && <p className="text-text-muted">Loading…</p>}
      {phase.kind === 'loadError' && (
        <div role="alert" className="flex items-center gap-2 text-error">
          <span>{DOCS_COPY.loadError}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}

      {(phase.kind === 'idle' || phase.kind === 'working' || phase.kind === 'confirmUnpublish') && !doc && (
        <div className="flex flex-col gap-2 text-text-muted">
          <p>{DOCS_COPY.intro}</p>
          <p>{DOCS_COPY.shown}</p>
          <p>{DOCS_COPY.never}</p>
          <label className="flex items-center gap-2 text-text">
            <input type="checkbox" checked={bodies} disabled={busy} onChange={(e) => setBodies(e.target.checked)} />
            {DOCS_COPY.bodies}
          </label>
          <p>{DOCS_COPY.bodiesHint}</p>
          <div>
            <Button size="sm" onClick={() => void preview()} disabled={busy || blocked}>
              {phase.kind === 'working' ? DOCS_COPY.previewing : DOCS_COPY.preview}
            </Button>
          </div>
        </div>
      )}

      {(phase.kind === 'idle' || phase.kind === 'working' || phase.kind === 'confirmUnpublish') && doc && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Input readOnly value={doc.url} aria-label="Public page URL" onFocus={(e) => e.currentTarget.select()} className="font-mono" />
            {/* An offline page has no reachable link; Update page republishes it after an upgrade. */}
            {doc.offlineReason !== 'plan' && (
              <>
                <Button size="sm" variant="outline" onClick={() => void copy()}>
                  <Copy size={11} aria-hidden />
                  {DOCS_COPY.copyLink}
                </Button>
                <Button size="sm" variant="outline" onClick={() => void voltApi['app:openExternal']({ url: doc.url })} disabled={offline}>
                  <ExternalLink size={11} aria-hidden />
                  {DOCS_COPY.open}
                </Button>
              </>
            )}
          </div>
          {doc.offlineReason === 'plan' && (
            <div role="status" className="flex flex-wrap items-center gap-2 text-error">
              <span>{DOCS_COPY.offlinePlan}</span>
              <EntryView entry={upsell} />
            </div>
          )}
          <p className="text-text-muted">
            {DOCS_COPY.last(formatRelativeTime(doc.updatedAt))} · {DOCS_COPY.snapshot}
          </p>
          <label className="flex items-center gap-2 text-text">
            <input type="checkbox" checked={bodies} disabled={busy} onChange={(e) => setBodies(e.target.checked)} />
            {DOCS_COPY.bodies}
          </label>
          {phase.kind === 'confirmUnpublish' ? (
            <div className="flex flex-wrap items-center gap-2 text-text">
              <span>{DOCS_COPY.unpublishConfirm}</span>
              <Button size="sm" variant="danger" onClick={() => void unpublish()}>
                {DOCS_COPY.unpublish}
              </Button>
              <Button size="sm" variant="ghost" data-autofocus onClick={() => setPhase({ kind: 'idle' })}>
                {DOCS_COPY.cancel}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void publish({ allowSecret: false, update: true })} disabled={busy || blocked}>
                {phase.kind === 'working' && phase.what === 'update' ? DOCS_COPY.updating : DOCS_COPY.update}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPhase({ kind: 'confirmUnpublish' })} disabled={busy || blocked}>
                {DOCS_COPY.unpublish}
              </Button>
            </div>
          )}
        </div>
      )}

      {phase.kind === 'review' && (
        <div className="flex flex-col gap-2">
          <p className="text-text">{DOCS_COPY.summary(phase.preview)}</p>
          {phase.preview.secretKeys.length > 0 ? (
            <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-error">
              <p className="font-medium">{DOCS_COPY.secretTitle}</p>
              <p>{DOCS_COPY.secretBody(phase.preview.secretKeys)}</p>
            </div>
          ) : (
            <p className="text-text">{DOCS_COPY.confirm}</p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={phase.preview.secretKeys.length > 0 ? 'danger' : 'primary'}
              onClick={() => void publish({ allowSecret: phase.preview.secretKeys.length > 0, update: phase.update })}
              disabled={blocked}
            >
              {phase.preview.secretKeys.length > 0 ? DOCS_COPY.publishAnyway : DOCS_COPY.publish}
            </Button>
            <Button size="sm" variant="ghost" data-autofocus onClick={() => setPhase({ kind: 'idle' })}>
              {DOCS_COPY.cancel}
            </Button>
          </div>
        </div>
      )}

      {phase.kind === 'secret' && (
        <div className="flex flex-col gap-2">
          <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-error">
            <p className="font-medium">{DOCS_COPY.secretTitle}</p>
            <p>{DOCS_COPY.secretBody(phase.keys)}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="danger" onClick={() => void publish({ allowSecret: true, update: phase.update })} disabled={blocked}>
              {DOCS_COPY.publishAnyway}
            </Button>
            <Button size="sm" variant="ghost" data-autofocus onClick={() => setPhase({ kind: 'idle' })}>
              {DOCS_COPY.cancel}
            </Button>
          </div>
        </div>
      )}

      {phase.kind === 'working' && phase.what === 'publish' && <p className="mt-2 text-text-muted">{DOCS_COPY.publishing}</p>}
      {blocked && (
        <p role="status" className="mt-2 text-text-muted">
          {planReadOnly ? DOCS_COPY.planReadOnly : DOCS_COPY.offline}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-error">
          {error}
        </p>
      )}
    </section>
  );
}
