import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';

import { useEffectiveTheme } from '@/stores/theme';

const EXTENSIONS = [markdown()];

/** CodeMirror markdown editor; a lazy chunk, only loaded when a description is edited. */
export default function MarkdownEditor({
  value,
  onChange,
  placeholder,
  fill = false,
  onSave,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** Fill the parent's height (the full-page Documentation editor). */
  fill?: boolean;
  /** Cmd/Ctrl+S. */
  onSave?: () => void;
}) {
  const theme = useEffectiveTheme();
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={EXTENSIONS}
      theme={theme}
      autoFocus
      basicSetup={{
        lineNumbers: false,
        foldGutter: false,
        autocompletion: false,
        highlightActiveLine: false,
        highlightActiveLineGutter: false,
      }}
      {...(fill ? { height: '100%' } : { minHeight: '120px', maxHeight: '420px' })}
      onKeyDown={(e) => {
        if (onSave && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          onSave();
        }
      }}
      className={fill ? 'h-full overflow-hidden text-[14px]' : 'overflow-auto text-13'}
      style={{ fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, monospace" }}
      placeholder={placeholder}
    />
  );
}
