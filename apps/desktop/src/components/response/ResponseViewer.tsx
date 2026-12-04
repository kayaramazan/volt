import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Copy,
  Check,
  CheckCircle2,
  Download,
  FilePlus2,
  Loader2,
  MinusCircle,
  PanelBottom,
  PanelRight,
  Puzzle,
  Send,
  XCircle,
} from 'lucide-react';
import { HISTORY_BODY_CAP, type ResponseBodyPayload } from '@volt/shared';
import type { EditorView } from '@codemirror/view';

import { Select } from '@/components/ui/Select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { ResponseBodyEditor, prettyForDisplay } from '@/components/request/CodeEditor';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { usePlugins } from '@/hooks/useData';
import {
  cn,
  formatBytes,
  formatDuration,
  mimeOf,
  statusColorClass,
} from '@/lib/util';
import { parseCookies, type ParsedCookie } from '@/lib/cookies';
import { suggestFilename } from '@/lib/contentDisposition';
import { voltApi } from '@/lib/volt-api';
import { takeDisplayBody } from '@/lib/response-body';

interface SendResponse {
  ok: boolean;
  statusCode?: number;
  statusText?: string;
  headers?: [string, string][];
  /** Key of the body held in main (F0.5 P-02); the store has metadata only. */
  responseId?: string;
  bodyTempFile?: string | null;
  bodyContentType?: string | null;
  bodySizeBytes?: number;
  errorCode?: string;
  errorMessage?: string;
  timing: {
    dnsMs: number | null;
    tcpMs: number | null;
    tlsMs: number | null;
    ttfbMs: number | null;
    downloadMs: number | null;
    totalMs: number;
  };
  preScript?: ScriptOutput;
  postScript?: ScriptOutput;
}

interface ScriptTest {
  name: string;
  passed: boolean;
  error?: string | null;
  skipped?: boolean;
}

interface ScriptOutput {
  logs: string[];
  error: string | null;
  tests?: ScriptTest[];
}

/** Moves the response between the bottom and the right of the request editor (persisted). */
function LayoutToggle({ className }: { className?: string }) {
  const layout = useSelection((s) => s.responseLayout);
  const setLayout = useSelection((s) => s.setResponseLayout);
  const toRight = layout !== 'right';
  const label = toRight ? 'Show response on the right' : 'Show response at the bottom';
  return (
    <button
      type="button"
      onClick={() => setLayout(toRight ? 'right' : 'bottom')}
      title={label}
      aria-label={label}
      className={cn('flex-shrink-0 rounded p-1 text-text-muted hover:bg-bg-elevated hover:text-text', className)}
    >
      {toRight ? <PanelRight size={13} /> : <PanelBottom size={13} />}
    </button>
  );
}

type BodyView = 'pretty' | 'raw' | 'preview';

interface Props {
  response: SendResponse | null;
  loading?: boolean;
  /** When set, the "Save as example" button opens the AddExample modal for this request. */
  requestId?: string | null;
  /** Re-run the request ("Send again" when the body is no longer available). */
  onSendAgain?: () => void;
}

export function ResponseViewer({ response, loading, requestId, onSendAgain }: Props) {
  if (!response) {
    if (loading) {
      return (
        <div className="relative flex h-full flex-col bg-bg">
          <IndeterminateBar />
          <LayoutToggle className="absolute right-1.5 top-1.5" />
          <div className="flex flex-1 items-center justify-center">
            <div className="flex flex-col items-center gap-2 text-xs text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              <p>Waiting for response…</p>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="relative flex h-full items-center justify-center bg-bg">
        <LayoutToggle className="absolute right-1.5 top-1.5" />
        <div className="text-center text-xs text-text-muted">
          <p>Press <kbd className="rounded border border-border bg-bg-elevated px-1.5 py-0.5 font-mono text-[10px]">⌘↵</kbd> to send the request</p>
        </div>
      </div>
    );
  }

  if (!response.ok) {
    return (
      <div className="flex h-full flex-col bg-bg">
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <div className="min-w-0 text-xs">
            <span className="font-medium text-error">Request failed</span>
            <span className="ml-2 text-text-muted">{response.timing.totalMs} ms</span>
          </div>
          <LayoutToggle />
        </div>
        <div className="flex flex-1 items-center justify-center p-4">
          <div className="max-w-md text-center">
            <p className="font-mono text-xs text-error">{response.errorCode}</p>
            <p className="mt-2 text-sm text-text">{response.errorMessage}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col bg-bg">
      {loading && <IndeterminateBar />}
      {/* Status bar */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-xs">
          <span className={cn('font-mono font-semibold', statusColorClass(response.statusCode))}>
            {response.statusCode} {response.statusText}
          </span>
          <span className="text-text-muted">{formatDuration(response.timing.totalMs)}</span>
          <span className="text-text-muted">{formatBytes(response.bodySizeBytes ?? 0)}</span>
          {loading && (
            <span className="flex items-center gap-1 text-accent">
              <Loader2 size={11} className="animate-spin" />
              Sending…
            </span>
          )}
        </div>
        <LayoutToggle />
      </div>

      <ScriptOutputBanner pre={response.preScript} post={response.postScript} />

      <ResponseTabs response={response} requestId={requestId ?? null} onSendAgain={onSendAgain} />
    </div>
  );
}

function ResponseTabs({
  response,
  requestId,
  onSendAgain,
}: {
  response: SendResponse;
  requestId: string | null;
  onSendAgain?: () => void;
}) {
  const cookies = useMemo(() => parseCookies(response.headers), [response.headers]);
  // pm.test() results from both script phases, in run order (pre, then post).
  const tests = useMemo(
    () => [...(response.preScript?.tests ?? []), ...(response.postScript?.tests ?? [])],
    [response.preScript, response.postScript],
  );
  const testsPassed = tests.filter((t) => t.passed && !t.skipped).length;
  const testsCounted = tests.filter((t) => !t.skipped).length;
  const hasScriptOutput =
    tests.length > 0 ||
    Boolean(response.preScript?.error || response.postScript?.error) ||
    (response.preScript?.logs.length ?? 0) + (response.postScript?.logs.length ?? 0) > 0;
  return (
    <Tabs defaultValue="body" className="flex flex-1 flex-col overflow-hidden">
      <TabsList>
        <TabsTrigger value="body">Body</TabsTrigger>
        <TabsTrigger value="headers">
          Headers
          {response.headers && response.headers.length > 0 && (
            <span className="ml-1 text-[10px] text-text-muted">{response.headers.length}</span>
          )}
        </TabsTrigger>
        <TabsTrigger value="cookies">
          Cookies
          {cookies.length > 0 && (
            <span className="ml-1 text-[10px] text-text-muted">{cookies.length}</span>
          )}
        </TabsTrigger>
        <TabsTrigger value="timing">Timing</TabsTrigger>
        <TabsTrigger value="tests">
          Tests
          {testsCounted > 0 && (
            <span
              className={cn(
                'ml-1 text-[10px]',
                testsPassed === testsCounted ? 'text-success' : 'text-error',
              )}
            >
              {testsPassed}/{testsCounted}
            </span>
          )}
          {testsCounted === 0 && (response.preScript?.error || response.postScript?.error) && (
            <span className="ml-1 text-[10px] text-error">!</span>
          )}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="body" className="overflow-hidden">
        <BodyTab response={response} requestId={requestId ?? null} onSendAgain={onSendAgain} />
      </TabsContent>
      <TabsContent value="headers" className="overflow-y-auto">
        <HeadersTab headers={response.headers ?? []} />
      </TabsContent>
      <TabsContent value="cookies" className="overflow-y-auto">
        <CookiesTab cookies={cookies} />
      </TabsContent>
      <TabsContent value="timing" className="overflow-y-auto">
        <TimingTab timing={response.timing} />
      </TabsContent>
      <TabsContent value="tests" className="overflow-y-auto">
        <TestsTab
          tests={tests}
          passed={testsPassed}
          counted={testsCounted}
          pre={response.preScript}
          post={response.postScript}
          hasScriptOutput={hasScriptOutput}
        />
      </TabsContent>
    </Tabs>
  );
}

/**
 * Postman-style "Test Results": one row per pm.test() with pass / fail /
 * skipped icon and the assertion message, followed by the script console.
 */
function TestsTab({
  tests,
  passed,
  counted,
  pre,
  post,
  hasScriptOutput,
}: {
  tests: ScriptTest[];
  passed: number;
  counted: number;
  pre?: ScriptOutput;
  post?: ScriptOutput;
  hasScriptOutput: boolean;
}) {
  if (!hasScriptOutput) {
    return (
      <p className="px-3 py-6 text-center text-xs text-text-muted">
        No tests ran. Add <code className="font-mono">pm.test(…)</code> calls in the request's Scripts tab.
      </p>
    );
  }
  const skipped = tests.length - counted;
  return (
    <div className="flex flex-col text-xs">
      {tests.length > 0 && (
        <>
          <div className="flex items-center gap-3 border-b border-border bg-bg-elevated px-3 py-1.5 text-[10px] uppercase tracking-wide text-text-muted">
            <span className={cn('font-semibold', passed === counted ? 'text-success' : 'text-error')}>
              {passed}/{counted} passed
            </span>
            {counted - passed > 0 && <span className="text-error">{counted - passed} failed</span>}
            {skipped > 0 && <span>{skipped} skipped</span>}
          </div>
          <ul>
            {tests.map((t, i) => {
              const Icon = t.skipped ? MinusCircle : t.passed ? CheckCircle2 : XCircle;
              const color = t.skipped ? 'text-text-muted' : t.passed ? 'text-success' : 'text-error';
              return (
                <li key={i} className="flex items-start gap-2 border-b border-border/40 px-3 py-1.5">
                  <Icon size={13} className={cn('mt-0.5 flex-shrink-0', color)} />
                  <div className="min-w-0 flex-1">
                    <p className={cn(t.skipped ? 'text-text-muted line-through' : 'text-text')}>{t.name}</p>
                    {!t.passed && !t.skipped && t.error && (
                      <p className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[11px] text-error">
                        {t.error}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {((pre && (pre.logs.length > 0 || pre.error)) || (post && (post.logs.length > 0 || post.error))) && (
        <div className="px-3 py-2">
          <p className="mb-1 text-[10px] uppercase tracking-wide text-text-muted">Console</p>
          <div className="space-y-1 text-[11px]">
            {pre && (pre.logs.length > 0 || pre.error) && <ScriptOutputRow label="Pre-request" output={pre} />}
            {post && (post.logs.length > 0 || post.error) && <ScriptOutputRow label="Post-response" output={post} />}
          </div>
        </div>
      )}
    </div>
  );
}

function BodyTab({
  response,
  requestId,
  onSendAgain,
}: {
  response: SendResponse;
  requestId: string | null;
  onSendAgain?: () => void;
}) {
  // Pretty / Raw / Preview — sticky across responses like Postman.
  const [view, setView] = useState<BodyView>('pretty');
  // One pane per response: its body state (loaded / evicted / formatting)
  // starts fresh, and the previous body is dropped with the old pane.
  return (
    <BodyPane
      key={response.responseId ?? 'no-body'}
      response={response}
      requestId={requestId}
      view={view}
      setView={setView}
      onSendAgain={onSendAgain}
    />
  );
}

type BodyLoad =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; body: ResponseBodyPayload };

/** Initial body state: temp-file metadata, the payload parked by the send, or a reload. */
function initialBodyLoad(response: SendResponse): BodyLoad {
  if (response.bodyTempFile) {
    return { status: 'ready', body: { kind: 'tempfile', size: response.bodySizeBytes ?? 0 } };
  }
  if (!response.responseId) {
    return { status: 'ready', body: { kind: 'evicted', size: response.bodySizeBytes ?? null } };
  }
  const parked = takeDisplayBody(response.responseId);
  return parked ? { status: 'ready', body: parked } : { status: 'loading' };
}

function BodyPane({
  response,
  requestId,
  view,
  setView,
  onSendAgain,
}: {
  response: SendResponse;
  requestId: string | null;
  view: BodyView;
  setView: (v: BodyView) => void;
  onSendAgain?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { open: openModal } = useModals();
  const { data: pluginsData } = usePlugins();
  const editorViewRef = useRef<EditorView | null>(null);
  const responseId = response.responseId ?? null;

  // The body lives in main (F0.5 P-02). This pane holds the one displayed
  // copy; the editor doc is the second.
  const [load, setLoad] = useState<BodyLoad>(() => initialBodyLoad(response));
  // Large bodies: 'formatting' while main re-indents, 'failed' if it couldn't.
  const [formatState, setFormatState] = useState<'idle' | 'formatting' | 'failed'>('idle');
  const [formatRequested, setFormatRequested] = useState(false);

  // One-shot reload (tab switched back, "Try again", "Plain text"); no polling.
  useEffect(() => {
    if (load.status !== 'loading' || !responseId) return;
    let alive = true;
    voltApi['response:getBody']({ responseId }).then(
      (body) => alive && setLoad({ status: 'ready', body }),
      () => alive && setLoad({ status: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [load.status, responseId]);

  const body = load.status === 'ready' ? load.body : null;
  const text = body?.kind === 'text' ? body.text : null;
  const large = body?.kind === 'text' && body.large;
  const formatted = body?.kind === 'text' && body.formatted === true;

  const mime = mimeOf(response.bodyContentType) ?? '';
  const isSvg = mime === 'image/svg+xml';
  // SVG is text: show its markup under Pretty/Raw and render it under Preview.
  const isImage = mime.startsWith('image/') && !isSvg;
  const canSaveBody =
    Boolean(response.bodyTempFile) ||
    (Boolean(responseId) && (body?.kind === 'text' || body?.kind === 'image' || body?.kind === 'binary'));

  // Transformers from loaded plugins that match this response's content-type.
  // An unset matchContentType means "any", so the entry shows up everywhere.
  const transformers = useMemo(() => {
    const all = pluginsData?.plugins.flatMap((p) => (p.error ? [] : p.transformers)) ?? [];
    const ct = (response.bodyContentType ?? '').toLowerCase();
    return all.filter(
      (t) =>
        !t.matchContentType ||
        ct.includes((t.matchContentType ?? '').toLowerCase()),
    );
  }, [pluginsData, response.bodyContentType]);

  // Active transformer + its output, if any (reset with the pane per response).
  const [transformerId, setTransformerId] = useState<string>('');
  const [transformResult, setTransformResult] = useState<
    | { ok: true; body: string; contentType: string | null; transformerName: string }
    | { ok: false; error: string; transformerName: string }
    | null
  >(null);
  const [transforming, setTransforming] = useState(false);

  const saveToFile = async () => {
    const defaultName = suggestFilename(response.headers, response.bodyContentType);
    try {
      if (response.bodyTempFile) {
        await voltApi['response:saveBody']({ defaultName, tempPath: response.bodyTempFile });
      } else if (responseId) {
        // Original bytes, from main.
        await voltApi['response:save']({ responseId, defaultName });
      }
    } catch (e) {
      // Surface in console; the native dialog already gives the user feedback.
      console.error('Failed to save response body', e);
    }
  };

  const runTransformer = async (id: string) => {
    if (!id) {
      setTransformerId('');
      setTransformResult(null);
      return;
    }
    const t = transformers.find((x) => x.id === id);
    if (!t || text == null) return;
    setTransformerId(id);
    setTransforming(true);
    try {
      const headers: Record<string, string> = {};
      for (const [k, v] of response.headers ?? []) headers[k] = v;
      const out = await voltApi['plugins:applyTransformer']({
        transformerId: id,
        // Same input as before: the pretty text for small bodies (computed on
        // demand, not kept), the text as is for large ones.
        body: large ? text : prettyForDisplay(text, language),
        contentType: response.bodyContentType ?? null,
        headers,
      });
      if (out.ok) {
        setTransformResult({
          ok: true,
          body: out.body,
          contentType: out.contentType,
          transformerName: t.name,
        });
      } else {
        setTransformResult({ ok: false, error: out.error, transformerName: t.name });
      }
    } finally {
      setTransforming(false);
    }
  };

  const formatAnyway = async () => {
    if (!responseId) return;
    setFormatRequested(true);
    setFormatState('formatting');
    try {
      const out = await voltApi['response:getBody']({ responseId, format: true });
      if (out.kind === 'text' && out.formatted) {
        // The formatted text replaces the plain one (still one copy + the doc).
        setLoad({ status: 'ready', body: out });
        setFormatState('idle');
      } else if (out.kind === 'evicted') {
        setLoad({ status: 'ready', body: out });
        setFormatState('idle');
      } else {
        setFormatState('failed');
      }
    } catch {
      setFormatState('failed');
    }
  };

  // Back to plain text: reload the original text from main.
  const plainText = () => {
    setFormatRequested(false);
    setFormatState('idle');
    setLoad({ status: 'loading' });
  };

  const language: 'json' | 'xml' | 'html' | 'javascript' | 'text' = useMemo(() => {
    const ct = (response.bodyContentType ?? '').toLowerCase();
    if (ct.includes('json')) return 'json';
    if (ct.includes('xml')) return 'xml';
    if (ct.includes('html')) return 'html';
    if (ct.includes('javascript')) return 'javascript';
    return 'text';
  }, [response.bodyContentType]);

  const canPreview = language === 'html' || isSvg;
  const effectiveView: BodyView = view === 'preview' && !canPreview ? 'pretty' : view;

  // "Raw" on a formatted large body means the original text again.
  useEffect(() => {
    // plainText only sets state; run when the view or format changes.
    if (formatted && effectiveView === 'raw') plainText();
  }, [formatted, effectiveView]);

  const displayedLanguage: 'json' | 'xml' | 'html' | 'javascript' | 'text' = useMemo(() => {
    if (!transformResult || !transformResult.ok) return language;
    const ct = (transformResult.contentType ?? '').toLowerCase();
    if (ct.includes('json')) return 'json';
    if (ct.includes('xml')) return 'xml';
    if (ct.includes('html')) return 'html';
    if (ct.includes('javascript')) return 'javascript';
    return 'text';
  }, [transformResult, language]);

  const copyBody = async () => {
    if (transformResult && transformResult.ok) {
      await navigator.clipboard.writeText(transformResult.body);
    } else if (large && responseId) {
      // Large bodies: main writes the clipboard from the original bytes.
      const r = await voltApi['response:copy']({ responseId });
      if (!r.ok) return;
    } else if (text != null) {
      // As currently displayed (pretty or raw); read from the editor on demand.
      const shown =
        editorViewRef.current?.state.doc.toString() ??
        (effectiveView === 'raw' ? text : prettyForDisplay(text, language));
      await navigator.clipboard.writeText(shown);
    } else {
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // Image preview takes priority over the binary/temp-file branches so users
  // see the image inline instead of a "binary content" placeholder.
  if (isImage && body?.kind === 'image') {
    return (
      <div className="flex h-full flex-col">
        <div className="flex flex-1 items-center justify-center overflow-auto p-4">
          <BlobImage data={body.bytes} type={mime} alt="Response" className="max-h-full max-w-full object-contain" />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-[10px] text-text-muted">
          <span>
            {response.bodyContentType} · {formatBytes(response.bodySizeBytes ?? 0)}
          </span>
          {canSaveBody && (
            <SaveBodyButton onClick={saveToFile} />
          )}
        </div>
      </div>
    );
  }

  if (isImage && response.bodyTempFile) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-center">
        <div>
          <p className="text-xs text-text-muted">
            Image too large to preview inline ({formatBytes(response.bodySizeBytes ?? 0)})
          </p>
          <p className="mt-1 font-mono text-[10px] text-text-muted">{response.bodyContentType}</p>
          <SaveBodyButton onClick={saveToFile} className="mt-3" />
        </div>
      </div>
    );
  }

  if (body?.kind === 'binary' || (body?.kind === 'image' && !isImage)) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-center">
        <div>
          <p className="text-xs text-text-muted">
            Binary content — {formatBytes(response.bodySizeBytes ?? 0)}
          </p>
          <p className="mt-1 font-mono text-[10px] text-text-muted">{response.bodyContentType}</p>
          {canSaveBody && <SaveBodyButton onClick={saveToFile} className="mt-3" />}
        </div>
      </div>
    );
  }

  if (response.bodyTempFile) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-center">
        <div>
          <p className="text-xs text-text-muted">
            Response too large to display ({formatBytes(response.bodySizeBytes ?? 0)})
          </p>
          <p className="mt-1 font-mono text-[10px] text-text-muted">{response.bodyTempFile}</p>
          <SaveBodyButton onClick={saveToFile} className="mt-3" />
        </div>
      </div>
    );
  }

  const bodyAbsent = text == null;
  const showPreview = effectiveView === 'preview' && !(transformResult && transformResult.ok);
  const offClass = 'cursor-not-allowed opacity-40 hover:text-text-muted';

  let content: ReactNode;
  if (load.status === 'loading') {
    content = (
      <BodyPlaceholder>
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        <p>Loading response body…</p>
      </BodyPlaceholder>
    );
  } else if (load.status === 'error') {
    content = (
      <BodyPlaceholder>
        <p>Couldn't load the response body.</p>
        <button
          type="button"
          onClick={() => setLoad({ status: 'loading' })}
          className="inline-flex items-center gap-1 rounded border border-border bg-bg-elevated px-2 py-1 text-[11px] text-text hover:bg-bg"
        >
          Try again
        </button>
        <p>Or send the request again.</p>
      </BodyPlaceholder>
    );
  } else if (body?.kind === 'evicted') {
    content = <BodyNotAvailable size={body.size ?? response.bodySizeBytes ?? null} onSendAgain={onSendAgain} />;
  } else if (formatState === 'formatting') {
    content = (
      <BodyPlaceholder>
        <Loader2 className="h-4 w-4 animate-spin text-accent" />
        <p>Formatting…</p>
      </BodyPlaceholder>
    );
  } else if (showPreview) {
    content = isSvg ? (
      <div className="flex h-full items-center justify-center overflow-auto bg-white p-4">
        <BlobImage data={text ?? ''} type="image/svg+xml" alt="SVG preview" className="max-h-full max-w-full object-contain" />
      </div>
    ) : (
      // Empty sandbox: no scripts, no same-origin access, no navigation —
      // the markup is untrusted server output.
      <iframe
        title="HTML preview"
        sandbox=""
        srcDoc={text ?? ''}
        className="h-full w-full border-0 bg-white"
      />
    );
  } else if (transformResult && transformResult.ok) {
    content = (
      <ResponseBodyEditor
        source={transformResult.body}
        language={displayedLanguage}
        className="h-full"
        viewRef={editorViewRef}
      />
    );
  } else {
    // Small: pretty-printed + highlighted as before. Large: plain text unless
    // the user chose "Format anyway" (main sent the formatted text).
    content = (
      <ResponseBodyEditor
        source={text ?? ''}
        pretty={!large && effectiveView !== 'raw'}
        language={effectiveView === 'raw' ? 'text' : language}
        plain={large && !formatted}
        className="h-full"
        viewRef={editorViewRef}
      />
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-border px-2 py-1">
        <div className="flex items-center overflow-hidden rounded border border-border text-[10px]">
          {(['pretty', 'raw', 'preview'] as BodyView[]).map((v) => {
            const disabled = v === 'preview' && !canPreview;
            return (
              <button
                key={v}
                type="button"
                disabled={disabled}
                onClick={() => setView(v)}
                className={cn(
                  'px-2 py-0.5 capitalize',
                  effectiveView === v ? 'bg-bg-elevated text-text' : 'text-text-muted hover:text-text',
                  disabled && offClass,
                )}
                title={disabled ? 'Preview is available for HTML and SVG responses' : undefined}
              >
                {v}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {transformers.length > 0 && (
            <div
              className={cn(
                'flex items-center gap-1 rounded px-1 py-0.5 text-[10px] text-text-muted',
                bodyAbsent && 'pointer-events-none opacity-40',
              )}
            >
              <Puzzle size={11} className={transforming ? 'animate-pulse text-accent' : undefined} />
              <Select
                variant="ghost"
                value={transformerId}
                onChange={(e) => runTransformer(e.target.value)}
                options={[
                  { value: '', label: 'Transform…' },
                  ...transformers.map((t) => ({ value: t.id, label: t.name })),
                ]}
                className="h-5 px-1 text-[10px]"
                title="Apply a plugin transformer to this response body"
                disabled={bodyAbsent}
              />
            </div>
          )}
          {(canSaveBody || bodyAbsent) && (
            <button
              type="button"
              onClick={saveToFile}
              disabled={bodyAbsent}
              className={cn(
                'flex items-center gap-1 rounded px-2 py-1 text-[10px] text-text-muted hover:text-text',
                bodyAbsent && offClass,
              )}
              title="Save response body to a file"
            >
              <Download size={11} />
              Save
            </button>
          )}
          {requestId && (
            <button
              type="button"
              onClick={() => openModal({ kind: 'add-example', requestId })}
              className="flex items-center gap-1 rounded px-2 py-1 text-[10px] text-text-muted hover:text-text"
              title="Save this request + response as an example"
            >
              <FilePlus2 size={11} />
              Save as example
            </button>
          )}
          <button
            type="button"
            onClick={copyBody}
            disabled={bodyAbsent}
            className={cn(
              'flex items-center gap-1 rounded px-2 py-1 text-[10px] text-text-muted hover:text-text',
              bodyAbsent && offClass,
            )}
            title="Copy the body as currently displayed"
          >
            {copied ? <Check size={11} className="text-success" /> : <Copy size={11} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      {large && !bodyAbsent && !(transformResult && transformResult.ok) && (
        <LargeBodyNotice
          size={response.bodySizeBytes ?? 0}
          formatted={formatted}
          failed={formatState === 'failed'}
          busy={formatState === 'formatting'}
          requested={formatRequested}
          onFormat={formatAnyway}
          onPlain={plainText}
        />
      )}
      {transformResult && !transformResult.ok && (
        <div className="mx-2 mt-1 rounded border border-error/30 bg-error/10 px-2 py-1 text-[11px] text-error">
          {transformResult.transformerName}: {transformResult.error}
        </div>
      )}
      {transformResult && transformResult.ok && (
        <div className="mx-2 mt-1 rounded border border-accent/30 bg-accent/10 px-2 py-1 text-[11px] text-accent">
          Transformed by <span className="font-semibold">{transformResult.transformerName}</span> ·{' '}
          {transformResult.contentType ?? 'no content-type'}
        </div>
      )}
      <div className="min-h-0 flex-1">{content}</div>
    </div>
  );
}

/** Centered placeholder in the body box (same height as the editor). */
function BodyPlaceholder({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-text-muted">
      {children}
    </div>
  );
}

/** F0.5-ui (b): body not stored or dropped; metadata is still shown. */
function BodyNotAvailable({ size, onSendAgain }: { size: number | null; onSendAgain?: () => void }) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // Mounted only while the Body tab is shown: move focus to the one action.
  useEffect(() => {
    buttonRef.current?.focus();
  }, []);
  const message =
    size != null && size > HISTORY_BODY_CAP
      ? `Body not stored (${formatBytes(size)} exceeds the ${formatBytes(HISTORY_BODY_CAP)} limit). Status, headers and timing are still shown.`
      : 'Body is no longer available. Status, headers and timing are still shown.';
  return (
    <BodyPlaceholder>
      <p className="max-w-sm">{message}</p>
      {onSendAgain && (
        <button
          ref={buttonRef}
          type="button"
          onClick={onSendAgain}
          className="inline-flex items-center gap-1 rounded border border-border bg-bg-elevated px-2 py-1 text-[11px] text-text hover:bg-bg"
          title="Send the request again"
        >
          <Send size={12} />
          Send again
        </button>
      )}
    </BodyPlaceholder>
  );
}

/** F0.5-ui P-03 notice strip for bodies over LARGE_BODY_THRESHOLD. */
function LargeBodyNotice({
  size,
  formatted,
  failed,
  busy,
  requested,
  onFormat,
  onPlain,
}: {
  size: number;
  formatted: boolean;
  failed: boolean;
  busy: boolean;
  requested: boolean;
  onFormat: () => void;
  onPlain: () => void;
}) {
  const strip = 'mx-2 mt-1 flex items-center justify-between gap-2 rounded border border-accent/30 bg-accent/10 px-2 py-1 text-[11px] text-accent';
  const action = 'shrink-0 rounded px-1 font-semibold hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent';
  if (failed) {
    return <div className={strip}>Couldn't format this response. Showing plain text.</div>;
  }
  if (formatted || (requested && busy)) {
    return (
      <div className={strip}>
        <span>Formatting enabled for this response.</span>
        <button type="button" onClick={onPlain} disabled={busy} className={action}>
          Plain text
        </button>
      </div>
    );
  }
  return (
    <div className={strip}>
      <span>Large response ({formatBytes(size)}). Shown as plain text to stay fast.</span>
      <button type="button" onClick={onFormat} className={action}>
        Format anyway
      </button>
    </div>
  );
}

/**
 * <img> backed by a Blob URL (no data: URL / base64 string). The URL is
 * revoked when the image unmounts or its data changes.
 */
function BlobImage({
  data,
  type,
  alt,
  className,
}: {
  data: Uint8Array | string;
  type: string;
  alt: string;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([data as BlobPart], { type }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [data, type]);
  return url ? <img src={url} alt={alt} className={className} /> : null;
}

/** `content-type` → `Content-Type`, the way browsers' dev tools and Postman show it. */
function formatHeaderName(name: string): string {
  return name.replace(/(^|-)([a-z])/g, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

function SaveBodyButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1 rounded border border-border bg-bg-elevated px-2 py-1 text-[11px] text-text hover:bg-bg',
        className,
      )}
      title="Save response body to a file"
    >
      <Download size={12} />
      Save to file
    </button>
  );
}

function HeadersTab({ headers }: { headers: [string, string][] }) {
  return (
    <table className="w-full text-xs">
      <tbody>
        {headers.map(([k, v], i) => (
          <tr key={i} className="border-b border-border/40">
            <td className="w-1/3 px-3 py-1.5 font-mono text-text-muted">{formatHeaderName(k)}</td>
            <td className="px-3 py-1.5 font-mono text-text break-all">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CookiesTab({ cookies }: { cookies: ParsedCookie[] }) {
  if (cookies.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-xs text-text-muted">
        No cookies set by this response.
      </p>
    );
  }
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b border-border bg-bg-elevated text-[10px] uppercase tracking-wide text-text-muted">
          <th className="px-3 py-1.5 text-left font-semibold">Name</th>
          <th className="px-3 py-1.5 text-left font-semibold">Value</th>
          <th className="px-3 py-1.5 text-left font-semibold">Domain</th>
          <th className="px-3 py-1.5 text-left font-semibold">Path</th>
          <th className="px-3 py-1.5 text-left font-semibold">Expires</th>
          <th className="px-3 py-1.5 text-left font-semibold">Flags</th>
        </tr>
      </thead>
      <tbody>
        {cookies.map((c, i) => {
          const flags = [
            c.httpOnly && 'HttpOnly',
            c.secure && 'Secure',
            c.sameSite && `SameSite=${c.sameSite}`,
          ].filter(Boolean);
          const expires = c.expires ?? (c.maxAge != null ? `Max-Age=${c.maxAge}` : '');
          return (
            <tr key={i} className="border-b border-border/40 align-top">
              <td className="px-3 py-1.5 font-mono text-text">{c.name}</td>
              <td className="px-3 py-1.5 font-mono text-text break-all">{c.value}</td>
              <td className="px-3 py-1.5 font-mono text-text-muted">{c.domain ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-text-muted">{c.path ?? '—'}</td>
              <td className="px-3 py-1.5 font-mono text-text-muted">{expires || '—'}</td>
              <td className="px-3 py-1.5 font-mono text-text-muted">
                {flags.length > 0 ? flags.join(' · ') : '—'}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function TimingTab({ timing }: { timing: SendResponse['timing'] }) {
  const phases = [
    { label: 'DNS', ms: timing.dnsMs },
    { label: 'TCP', ms: timing.tcpMs },
    { label: 'TLS', ms: timing.tlsMs },
    { label: 'TTFB', ms: timing.ttfbMs },
    { label: 'Download', ms: timing.downloadMs },
    { label: 'Total', ms: timing.totalMs, total: true },
  ];

  const max = Math.max(...phases.filter((p) => !p.total).map((p) => p.ms ?? 0));

  return (
    <div className="p-4">
      <div className="space-y-2">
        {phases.map((p) => (
          <div key={p.label}>
            <div className="flex items-baseline justify-between text-xs">
              <span className={cn(p.total ? 'font-semibold text-text' : 'text-text-muted')}>{p.label}</span>
              <span className="font-mono text-text">{p.ms == null ? '—' : `${p.ms} ms`}</span>
            </div>
            {!p.total && p.ms != null && max > 0 && (
              <div className="mt-0.5 h-1 w-full overflow-hidden rounded bg-bg-elevated">
                <div
                  className="h-full bg-accent"
                  style={{ width: `${(p.ms / max) * 100}%` }}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * 2px indeterminate progress bar pinned to the top of the response viewer.
 * Animation defined in global.css (.volt-indeterminate-bar).
 */
function IndeterminateBar() {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] overflow-hidden bg-accent/15">
      <div className="volt-indeterminate-bar h-full w-1/3 bg-accent" />
    </div>
  );
}

function ScriptOutputBanner({ pre, post }: { pre?: ScriptOutput; post?: ScriptOutput }) {
  const hasPre = pre && (pre.logs.length > 0 || pre.error);
  const hasPost = post && (post.logs.length > 0 || post.error);
  if (!hasPre && !hasPost) return null;
  return (
    <div className="border-b border-border bg-bg-elevated px-3 py-1.5 text-[11px]">
      {hasPre && <ScriptOutputRow label="Pre-request" output={pre!} />}
      {hasPost && <ScriptOutputRow label="Post-response" output={post!} />}
    </div>
  );
}

function ScriptOutputRow({ label, output }: { label: string; output: ScriptOutput }) {
  return (
    <details>
      <summary className="cursor-pointer">
        <span className="font-semibold text-text">{label}</span>{' '}
        {output.error ? (
          <span className="text-error">script error</span>
        ) : (
          <span className="text-text-muted">{output.logs.length} log{output.logs.length === 1 ? '' : 's'}</span>
        )}
      </summary>
      <div className="mt-1 space-y-0.5 font-mono">
        {output.error && <p className="text-error">{output.error}</p>}
        {output.logs.map((line, i) => (
          <p key={i} className="text-text-muted">{line}</p>
        ))}
      </div>
    </details>
  );
}
