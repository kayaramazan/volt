import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';

import { useEffectiveTheme } from '@/stores/theme';

const EXTENSIONS = [markdown()];

/** CodeMirror markdown editor; a lazy chunk, only loaded when a description is edited. */
export default function MarkdownEditor({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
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
      minHeight="120px"
      maxHeight="420px"
      className="overflow-auto text-13"
      style={{ fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, monospace" }}
      placeholder={placeholder}
    />
  );
}
