import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText, Lock, UploadCloud, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';

import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { useModals } from '@/stores/modals';
import { useSelection } from '@/stores/selection';
import { voltApi } from '@/lib/volt-api';
import { detectImportFormat, type ImportSource } from '@/lib/import-detect';
import { cn } from '@/lib/util';

interface ImportResult {
  success: boolean;
  summary: { collections: number; requests: number; environments: number; warnings: string[] };
  errorMessage?: string;
}

interface Source {
  /** Source kind detected from content. */
  kind: ImportSource;
  /** Human label for the detection badge. */
  label: string;
  /** Detection explanation shown under the badge. */
  hint: string;
  /** Either content (paste / dragged) or a filePath the user picked. */
  content?: string;
  filePath?: string;
  fileName?: string;
}

/**
 * Auto-detecting import modal. The user drops a file, picks one via the
 * native dialog, or pastes text. Chita sniffs the content for the format
 * (Postman / Insomnia / OpenAPI / HAR / cURL) and shows a badge. The Import
 * button is only enabled once detection succeeds.
 */
export function ImportModal() {
  const { current, close } = useModals();
  const isOpen = current.kind === 'import';
  const { workspaceId } = useSelection();
  const qc = useQueryClient();

  const [source, setSource] = useState<Source | null>(null);
  const [paste, setPaste] = useState('');
  const [hovering, setHovering] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);

  // Detection from the paste textarea — runs on every change.
  const pasteDetection = useMemo(
    () => (paste.trim() ? detectImportFormat(paste) : null),
    [paste],
  );

  function reset() {
    setSource(null);
    setPaste('');
    setHovering(false);
    setRunning(false);
    setResult(null);
    setError(null);
  }

  async function loadFromPath(filePath: string, fileName?: string) {
    setError(null);
    setResult(null);
    const r = (await voltApi['app:readFileText']({ filePath })) as {
      content: string;
      truncated: boolean;
      error?: string;
    };
    if (r.error) {
      setError(`Couldn't read file: ${r.error}`);
      return;
    }
    const det = detectImportFormat(r.content, fileName ?? filePath);
    if (!det) {
      setError(
        "Couldn't recognize this file as Postman, Insomnia, OpenAPI, HAR, or cURL. Check the format and try again.",
      );
      return;
    }
    setSource({
      kind: det.source,
      label: det.label,
      hint: det.hint,
      // We keep the path so the main process reads the full file at import
      // time (the renderer preview may be truncated).
      filePath,
      fileName: fileName ?? filePath.split(/[\\/]/).pop(),
    });
  }

  // Confirm the paste detection automatically whenever it changes. Lets the
  // user see the badge appear as they paste.
  useEffect(() => {
    if (paste && pasteDetection) {
      setSource({
        kind: pasteDetection.source,
        label: pasteDetection.label,
        hint: pasteDetection.hint,
        content: paste,
      });
    } else {
      // Paste cleared or no longer recognized — don't leave a stale badge
      // (and an enabled Import button) pointing at content that's gone.
      setSource((prev) => (prev && prev.content !== undefined ? null : prev));
    }
  }, [paste, pasteDetection]);

  async function pickFile() {
    // Native dialog filters help users find the right file without scrolling
    // through every random JSON in their Downloads folder. We still accept
    // any file via "All files" since the content sniffer is the real check.
    const r = await voltApi['app:showFilePicker']({
      filters: [
        { name: 'Chita-importable', extensions: ['json', 'yaml', 'yml', 'har'] },
        { name: 'HAR (HTTP Archive)', extensions: ['har'] },
        { name: 'JSON', extensions: ['json'] },
        { name: 'YAML', extensions: ['yaml', 'yml'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (!r.cancelled && r.filePath) {
      await loadFromPath(r.filePath);
    }
  }

  async function onDrop(e: DragEvent) {
    e.preventDefault();
    setHovering(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    // Files dragged from disk into Electron have a real path on .path
    const filePath = (file as unknown as { path?: string }).path;
    if (filePath) {
      await loadFromPath(filePath, file.name);
    } else {
      // No path (Chromium DnD without main bridge) — read inline.
      const text = await file.text();
      const det = detectImportFormat(text, file.name);
      if (!det) {
        setError(
          "Couldn't recognize this file as Postman, Insomnia, OpenAPI, HAR, or cURL.",
        );
        return;
      }
      setSource({
        kind: det.source,
        label: det.label,
        hint: det.hint,
        content: text,
        fileName: file.name,
      });
    }
  }

  async function runImport() {
    if (!workspaceId || !source) return;
    setRunning(true);
    setError(null);
    try {
      const r = (await voltApi['import:source']({
        workspaceId,
        source: source.kind,
        filePath: source.filePath,
        content: source.content,
      })) as ImportResult;
      setResult(r);
      if (r.success) {
        qc.invalidateQueries({ queryKey: ['collections', workspaceId] });
        qc.invalidateQueries({ queryKey: ['requests', workspaceId] });
        qc.invalidateQueries({ queryKey: ['environments', workspaceId] });
      }
    } catch (e) {
      // IPC rejection (validation failure, main-process crash) — surface it
      // instead of silently leaving the user on the same screen.
      setError(`Import failed: ${(e as Error).message}`);
    } finally {
      setRunning(false);
    }
  }

  // A picked or dropped file (as opposed to pasted text).
  const fileChosen = !!source?.fileName;
  const finish = () => {
    reset();
    close();
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) => {
        if (!v) finish();
      }}
      title="Import"
      description="Bring in collections, requests and environments. The format is detected for you."
      icon={<Download size={17} />}
      className="max-w-xl"
      footer={
        result ? (
          <>
            <span />
            <div className="flex gap-2">
              <Button variant="ghost" type="button" onClick={reset}>
                Import another
              </Button>
              <Button variant="primary" type="button" onClick={finish} data-autofocus>
                Done
              </Button>
            </div>
          </>
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-text-muted">
              <Lock size={11} className="flex-shrink-0" aria-hidden />
              <span className="truncate">Read on this device. Nothing is uploaded.</span>
            </span>
            <div className="flex flex-shrink-0 gap-2">
              <Button variant="ghost" onClick={close} type="button">
                Cancel
              </Button>
              <Button variant="primary" onClick={runImport} disabled={!source || running} type="button">
                {running ? 'Importing…' : 'Import'}
              </Button>
            </div>
          </>
        )
      }
    >
      {result ? (
        <ResultView result={result} />
      ) : (
        <div className="space-y-4">
          {source && fileChosen ? (
            /* A file is chosen: show it instead of the drop zone. */
            <div className="flex items-center gap-3 rounded-lg border border-border bg-bg px-3 py-3">
              <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-success/10 text-success" aria-hidden>
                <FileText size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-xs text-text">{source.fileName}</p>
                <p className="mt-0.5 truncate text-[11px] text-text-muted">{source.hint}</p>
              </div>
              <FormatBadge label={source.label} />
              <button
                type="button"
                onClick={() => setSource(null)}
                aria-label="Remove file"
                title="Remove file"
                className="flex-shrink-0 rounded p-1 text-text-muted hover:bg-bg-elevated hover:text-text"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <div
              onDragEnter={(e) => {
                e.preventDefault();
                setHovering(true);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDragLeave={(e) => {
                // dragleave fires on child enter — filter to actual leave
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                setHovering(false);
              }}
              onDrop={onDrop}
              className={cn(
                'flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-7 text-center transition-colors',
                hovering ? 'border-accent bg-accent/5' : 'border-border bg-bg',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'flex h-10 w-10 items-center justify-center rounded-full border border-border bg-bg-elevated transition-colors',
                  hovering ? 'text-accent' : 'text-text-muted',
                )}
              >
                <UploadCloud size={18} />
              </span>
              <p className="mt-3 text-13 font-medium text-text">{hovering ? 'Drop to add the file' : 'Drop a file here'}</p>
              <p className="mt-0.5 text-xs text-text-muted">JSON, YAML or HAR</p>
              <Button variant="outline" size="sm" type="button" onClick={pickFile} className="mt-3 bg-bg-elevated px-3">
                Choose file
              </Button>
              <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                {FORMATS.map((f) => (
                  <span key={f} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-text-muted">
                    {f}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Paste: hidden once a file is chosen, so there is one source at a time. */}
          {!fileChosen && (
            <div>
              <div className="mb-3 flex items-center gap-3 text-[11px] uppercase tracking-wide text-text-muted">
                <span className="h-px flex-1 bg-border" />
                or paste
                <span className="h-px flex-1 bg-border" />
              </div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="import-paste" className="text-xs font-medium text-text-muted">
                  cURL command or file contents
                </label>
                {source && <FormatBadge label={source.label} />}
              </div>
              <textarea
                id="import-paste"
                ref={pasteRef}
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                spellCheck={false}
                placeholder={"curl https://api.example.com/users -H 'Authorization: Bearer …'"}
                className="h-24 w-full resize-none rounded-md border border-border bg-bg px-2.5 py-2 font-mono text-xs text-text outline-none placeholder:text-text-muted focus:ring-1 focus:ring-accent"
              />
              {paste.trim() && !pasteDetection && (
                <p className="mt-1.5 text-[11px] text-warning">
                  Not recognized yet. Expected a cURL command, a Postman or Insomnia export, an OpenAPI spec or a HAR file.
                </p>
              )}
              {source && <p className="mt-1.5 text-[11px] text-text-muted">{source.hint}</p>}
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-error/30 bg-error/5 px-3 py-2 text-xs text-error">
              <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
              <p className="flex-1">{error}</p>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

const FORMATS = ['Postman', 'Insomnia', 'OpenAPI / Swagger', 'HAR', 'cURL'];

function FormatBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-medium text-success">
      <CheckCircle2 size={11} aria-hidden />
      {label}
    </span>
  );
}

function ResultView({ result }: { result: ImportResult }) {
  const s = result.summary;
  if (!result.success) {
    return (
      <div className="flex flex-col items-center py-4 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-error/10 text-error" aria-hidden>
          <AlertTriangle size={18} />
        </span>
        <p className="mt-3 text-13 font-medium text-text">Import failed</p>
        <p className="selectable mt-1 max-w-sm text-xs text-text-muted">{result.errorMessage ?? 'Nothing was imported.'}</p>
      </div>
    );
  }
  const stats: Array<[number, string]> = [
    [s.requests, s.requests === 1 ? 'Request' : 'Requests'],
    [s.collections, s.collections === 1 ? 'Collection' : 'Collections'],
    [s.environments, s.environments === 1 ? 'Environment' : 'Environments'],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center pt-2 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-success/10 text-success" aria-hidden>
          <CheckCircle2 size={18} />
        </span>
        <p className="mt-3 text-13 font-medium text-text">Import complete</p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {stats.map(([n, label]) => (
          <div key={label} className="rounded-lg border border-border bg-bg px-3 py-2.5 text-center">
            <p className={cn('text-lg font-semibold tabular-nums', n > 0 ? 'text-text' : 'text-text-muted')}>{n}</p>
            <p className="text-[11px] text-text-muted">{label}</p>
          </div>
        ))}
      </div>
      {s.warnings.length > 0 && (
        <div className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-warning">
            <AlertTriangle size={12} aria-hidden />
            {s.warnings.length} {s.warnings.length === 1 ? 'note' : 'notes'}
          </p>
          <ul className="selectable mt-1 max-h-28 list-disc overflow-y-auto pl-4 text-[11px] text-text-muted">
            {s.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
