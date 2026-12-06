import { lazy, Suspense, useMemo, useState } from 'react';
import { renderDocsMarkdown } from '@volt/shared/docs-markdown';
import { Eye, Pencil } from 'lucide-react';

import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/util';
import { toast } from '@/stores/toasts';

// Lazy: CodeMirror is fetched only when someone edits a description.
const MarkdownEditor = lazy(() => import('./MarkdownEditor'));

/**
 * Markdown description with an inline editor. The draft is seeded once when
 * editing starts, so a background refetch of the folder / request list never
 * discards unsaved text (same rule as CollectionDocsModal).
 */
export function DescriptionBlock({
  value,
  canEdit,
  onSave,
  emptyText = 'No description yet.',
  label = 'description',
}: {
  value: string;
  canEdit: boolean;
  onSave: (next: string) => Promise<unknown>;
  emptyText?: string;
  label?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const html = useMemo(() => (value ? renderDocsMarkdown(value) : ''), [value]);
  const previewHtml = useMemo(
    () => (editing && preview ? renderDocsMarkdown(draft || '*Nothing to preview.*') : ''),
    [editing, preview, draft],
  );

  async function save() {
    setSaving(true);
    try {
      await onSave(draft);
      setEditing(false);
      setPreview(false);
    } catch (err) {
      toast.error(`Could not save ${label}`, err);
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <div className="my-2 rounded-md border border-border bg-bg">
        <div className="min-h-[120px]">
          {preview ? (
            <div
              className="prose-volt min-h-[120px] p-3 text-13 text-text"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          ) : (
            <Suspense fallback={<div className="p-3 text-xs text-text-muted">Loading editor…</div>}>
              <MarkdownEditor
                value={draft}
                onChange={setDraft}
                placeholder="Markdown: tables, fenced code and task lists are supported."
              />
            </Suspense>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border px-2 py-1.5">
          <button
            type="button"
            onClick={() => setPreview((p) => !p)}
            className={cn(
              'flex items-center gap-1 rounded px-2 py-0.5 text-xs text-text-muted hover:text-text',
              preview && 'bg-bg-elevated text-text',
            )}
          >
            <Eye size={12} /> Preview
          </button>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setPreview(false); }}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={save} disabled={saving || draft === value}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="group relative my-2">
      {html ? (
        <div className="prose-volt text-13 text-text" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <p className="text-xs italic text-text-muted">{emptyText}</p>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={() => { setDraft(value); setEditing(true); }}
          className="mt-1 flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-text-muted hover:bg-bg-elevated hover:text-text"
          aria-label={`Edit ${label}`}
        >
          <Pencil size={11} /> Edit
        </button>
      )}
    </div>
  );
}
