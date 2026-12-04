// F4 field diff blocks (scalar, keyed rows, code). Shared by the change
// history panel and the F6b merge dialog; pure presentation, no requests.

import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { CodeEditor } from '@/components/request/CodeEditor';
import { capText, type DiffBlock } from '@/lib/change-history';

export function DiffBlockView({ block, full, onShowAll }: { block: DiffBlock; full: boolean; onShowAll: () => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-[11px] font-medium text-text">{block.label}</p>
      {block.kind === 'scalar' && <ScalarDiff before={block.before} after={block.after} />}
      {block.kind === 'note' && <p className="text-[11px] text-text-muted">{block.text}</p>}
      {block.kind === 'keyed' && <KeyedDiff rows={block.rows} />}
      {block.kind === 'code' && (
        <CodeDiff
          language={block.language}
          before={block.before}
          after={block.after}
          serverCut={!!block.truncated}
          full={full}
          onShowAll={onShowAll}
        />
      )}
    </div>
  );
}

function ScalarDiff({ before, after }: { before?: string; after?: string }) {
  return (
    <div className="select-text font-mono text-[11px]">
      {before !== undefined && (
        <p className="break-all text-error">
          <span aria-hidden>- </span>
          <span className="sr-only">Before: </span>
          {before || '(empty)'}
        </p>
      )}
      {after !== undefined && (
        <p className="break-all text-success">
          <span aria-hidden>+ </span>
          <span className="sr-only">After: </span>
          {after || '(empty)'}
        </p>
      )}
    </div>
  );
}

const MARK_LABEL = { '+': 'added', '-': 'removed', '~': 'changed' } as const;

function KeyedDiff({ rows }: { rows: Array<{ mark: '+' | '-' | '~'; key: string; text: string }> }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 20);
  if (rows.length === 0) return <p className="text-[11px] text-text-muted">No key changes.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="select-text font-mono text-[11px]">
        <tbody>
          {shown.map((r, i) => (
            <tr key={`${r.mark}${r.key}${i}`} className={r.mark === '+' ? 'text-success' : r.mark === '-' ? 'text-error' : 'text-text'}>
              <td className="pr-1 align-top" aria-label={MARK_LABEL[r.mark]}>
                {r.mark}
              </td>
              <td className="whitespace-nowrap pr-3 align-top">{r.key || '(no key)'}</td>
              <td className="break-all align-top text-text-muted">{r.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!all && rows.length > 20 && (
        <div className="flex items-center gap-2 pt-1 text-[11px] text-text-muted">
          <span>and {rows.length - 20} more changes</span>
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            Show all
          </Button>
        </div>
      )}
    </div>
  );
}

function CodeDiff({
  language,
  before,
  after,
  serverCut,
  full,
  onShowAll,
}: {
  language: 'json' | 'text';
  before?: string;
  after?: string;
  /** The server sent only the first 20 KB (a cut JSON text: shown as text). */
  serverCut: boolean;
  full: boolean;
  onShowAll: () => void;
}) {
  const b = before !== undefined ? capText(before, full) : null;
  const a = after !== undefined ? capText(after, full) : null;
  const truncated = serverCut || !!(b?.truncated || a?.truncated);
  const lang = serverCut ? 'text' : language;
  return (
    <div className="flex flex-col gap-1">
      {truncated && !full && (
        <div className="flex items-center gap-2 text-[11px] text-text-muted">
          <span>Large body: showing the first 20 KB.</span>
          <Button size="sm" variant="ghost" onClick={onShowAll}>
            Show all
          </Button>
        </div>
      )}
      {b && (
        <div>
          <p className="text-[10px] uppercase text-text-muted">Before</p>
          <div className="flex max-h-48 min-h-[3rem] flex-col overflow-auto rounded border border-border">
            <CodeEditor value={b.text} language={lang} readOnly className="min-h-[3rem]" />
          </div>
        </div>
      )}
      {a && (
        <div>
          <p className="text-[10px] uppercase text-text-muted">After</p>
          <div className="flex max-h-48 min-h-[3rem] flex-col overflow-auto rounded border border-border">
            <CodeEditor value={a.text} language={lang} readOnly className="min-h-[3rem]" />
          </div>
        </div>
      )}
    </div>
  );
}
