import { useMemo } from 'react';
import { renderDocsMarkdown } from '@volt/shared/docs-markdown';
import { Pencil } from 'lucide-react';

/**
 * Rendered markdown description. "Edit" opens the folder tab's full-page
 * Documentation editor on this document (FolderDocumentation).
 */
export function DescriptionBlock({
  value,
  canEdit,
  onEdit,
  emptyText = 'No description yet.',
  label = 'description',
}: {
  value: string;
  canEdit: boolean;
  onEdit: () => void;
  emptyText?: string;
  label?: string;
}) {
  const html = useMemo(() => (value ? renderDocsMarkdown(value) : ''), [value]);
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
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
          className="mt-1 flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-text-muted hover:bg-bg-elevated hover:text-text"
          aria-label={`Edit ${label}`}
        >
          <Pencil size={11} /> Edit
        </button>
      )}
    </div>
  );
}
