import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import CodeMirror, { EditorState, Prec, getDefaultExtensions, type Extension } from '@uiw/react-codemirror';
import { EditorView, keymap } from '@codemirror/view';
import { json } from '@codemirror/lang-json';
import { xml } from '@codemirror/lang-xml';
import { javascript } from '@codemirror/lang-javascript';
import { html } from '@codemirror/lang-html';

import { cn, prettyPrintJson, prettyPrintXml } from '@/lib/util';
import { voltVarHighlight } from '@/lib/var-highlight';
import { VarEditor } from '@/components/ui/VarEditor';
import { useEffectiveTheme } from '@/stores/theme';
import { useReadOnlyContext } from '@/lib/readonly';

type Language = 'json' | 'xml' | 'javascript' | 'html' | 'text';

interface Props {
  value: string;
  onChange?: (value: string) => void;
  language?: Language;
  readOnly?: boolean;
  className?: string;
  placeholder?: string;
  /** When true, clicking a `{{var}}` opens an inline editor popup. */
  enableVarEditor?: boolean;
}

const langExt = {
  json: () => json(),
  xml: () => xml(),
  javascript: () => javascript({ jsx: false }),
  html: () => html(),
  text: () => null,
} as const;

// CodeMirror's default keymap binds Mod-Enter to insertBlankLine, so pressing
// Cmd/Ctrl+Enter to send a request also added a newline to the body. Claim the
// key here so the editor leaves the text alone. The event still bubbles to the
// document-level `useHotkey('mod+enter')` listener that sends the request.
const swallowModEnter = Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => true }]));

interface VarPopup {
  name: string;
  x: number;
  y: number;
}

/**
 * Thin wrapper around react-codemirror with dark theme + custom font.
 * Used in request body editor and response body viewer. When enableVarEditor
 * is on (default), clicking a `{{var}}` reference opens a small popup with
 * an editable input bound to the variable's underlying value.
 */
export function CodeEditor({
  value,
  onChange,
  language = 'text',
  readOnly,
  className,
  placeholder,
  enableVarEditor = true,
}: Props) {
  // F1-02: read-only inside a view-only workspace editor (cursor and
  // selection still work).
  const ctxReadOnly = useReadOnlyContext();
  const editorTheme = useEffectiveTheme();
  const { varExtension, popupNode } = useVarPopup();

  const extensions = useMemo(() => {
    const ext = langExt[language]?.();
    // Array element type spans LanguageSupport | ViewPlugin | Extension —
    // CodeMirror accepts any of them but the TS inference picks the narrowest
    // pair. Widening to `unknown` keeps the JSX-prop typing happy.
    const base: unknown[] = ext
      ? [swallowModEnter, ext, voltVarHighlight]
      : [swallowModEnter, voltVarHighlight];
    if (enableVarEditor) base.push(varExtension);
    return base;
  }, [language, enableVarEditor, varExtension]);

  return (
    <>
      <CodeMirror
        value={value}
        onChange={onChange}
        extensions={extensions as never}
        readOnly={readOnly || ctxReadOnly}
        placeholder={placeholder}
        theme={editorTheme}
        basicSetup={{
          lineNumbers: true,
          foldGutter: true,
          autocompletion: false,
          highlightActiveLine: false,
          highlightActiveLineGutter: false,
          bracketMatching: true,
          closeBrackets: true,
          searchKeymap: true,
        }}
        className={cn('h-full overflow-auto text-13', className)}
        style={{ fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, monospace" }}
      />
      {popupNode}
    </>
  );
}

/**
 * Hover popup for `{{var}}` references: the CodeMirror DOM handlers plus the
 * portal to render. `varExtension` is stable for the component's lifetime.
 */
function useVarPopup(): { varExtension: Extension; popupNode: ReactNode } {
  const [popup, setPopup] = useState<VarPopup | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const popupHasFocusRef = useRef(false);

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current != null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(
    (ms = 180) => {
      cancelClose();
      closeTimerRef.current = window.setTimeout(() => {
        if (!popupHasFocusRef.current) setPopup(null);
      }, ms);
    },
    [cancelClose],
  );

  // Esc closes immediately.
  useEffect(() => {
    if (!popup) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelClose();
        setPopup(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [popup, cancelClose]);

  // Cleanup pending close timer on unmount.
  useEffect(() => () => cancelClose(), [cancelClose]);

  const varExtension = useMemo(
    () =>
      EditorView.domEventHandlers({
        mouseover(event) {
          const target = event.target as HTMLElement | null;
          const varEl = target?.closest?.('.cm-volt-var') as HTMLElement | null;
          if (!varEl) return false;
          const raw = varEl.textContent ?? '';
          const m = /\{\{\s*(\$?[\w.-]+)\s*\}\}/.exec(raw);
          const name = m?.[1] ?? '';
          if (!name) return false;
          // Cancel any pending close from a prior mouseout.
          cancelClose();
          // Only reposition if we moved to a different var.
          setPopup((prev) => {
            if (prev?.name === name) return prev;
            const rect = varEl.getBoundingClientRect();
            return { name, x: rect.left, y: rect.bottom + 2 };
          });
          return false; // don't preventDefault — let CM handle clicks normally
        },
        mouseout(event) {
          const target = event.target as HTMLElement | null;
          const related = (event as MouseEvent).relatedTarget as HTMLElement | null;
          const wasOnVar = target?.closest?.('.cm-volt-var');
          const stillOnSameVar = related?.closest?.('.cm-volt-var');
          if (wasOnVar && !stillOnSameVar) {
            scheduleClose();
          }
          return false;
        },
      }),
    [cancelClose, scheduleClose],
  );

  const popupNode =
    popup &&
    createPortal(
      <div
        className="fixed z-50"
        style={{ top: popup.y, left: popup.x }}
        onMouseEnter={cancelClose}
        onMouseLeave={() => scheduleClose()}
        onFocusCapture={() => {
          popupHasFocusRef.current = true;
          cancelClose();
        }}
        onBlurCapture={(e) => {
          const next = e.relatedTarget as Node | null;
          if (!e.currentTarget.contains(next)) {
            popupHasFocusRef.current = false;
            scheduleClose();
          }
        }}
      >
        <VarEditor name={popup.name} onClose={() => setPopup(null)} />
      </div>,
      document.body,
    );

  return { varExtension, popupNode };
}

// ─────────────────────────────────────────────────────────
// Response body editor (F0.5 P-02/P-03)
// ─────────────────────────────────────────────────────────

// Same basic setup as <CodeEditor>, so small responses look identical.
const BASIC_SETUP = {
  lineNumbers: true,
  foldGutter: true,
  autocompletion: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  bracketMatching: true,
  closeBrackets: true,
  searchKeymap: true,
} as const;
// Large bodies: no folding or bracket matching (plain text stays fast).
const BASIC_SETUP_PLAIN = { ...BASIC_SETUP, foldGutter: false, bracketMatching: false, closeBrackets: false };
// @uiw/react-codemirror adds this so the scroller fills the pane.
const FILL_HEIGHT = EditorView.theme({ '& .cm-scroller': { height: '100% !important' } });

/** Pretty-print for the Pretty view (small bodies only); falls back to the text. */
export function prettyForDisplay(text: string, language: Language): string {
  if (language === 'json') return prettyPrintJson(text) ?? text;
  if (language === 'xml') return prettyPrintXml(text);
  return text;
}

interface ResponseBodyEditorProps {
  /** Body text as received. Not copied: the only other copy is the editor doc. */
  source: string;
  /** Pretty-print `source` (JSON / XML) straight into the doc. */
  pretty?: boolean;
  language?: Language;
  /** Large body: no language, highlighting, folding or bracket matching. */
  plain?: boolean;
  className?: string;
  /** Receives the view (for Copy: `view.state.doc.toString()` on demand). */
  viewRef?: MutableRefObject<EditorView | null>;
}

/**
 * Read-only viewer for response bodies. Unlike <CodeEditor> it holds no
 * `value` prop copy and never stringifies the doc on render: one EditorView
 * per mount, a new body replaces its state via `setState`, and the view is
 * destroyed on unmount.
 */
export function ResponseBodyEditor({
  source,
  pretty = false,
  language = 'text',
  plain = false,
  className,
  viewRef,
}: ResponseBodyEditorProps) {
  const theme = useEffectiveTheme();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const ownViewRef = useRef<EditorView | null>(null);
  const { varExtension, popupNode } = useVarPopup();

  useLayoutEffect(() => {
    const view = new EditorView({ parent: hostRef.current! });
    ownViewRef.current = view;
    if (viewRef) viewRef.current = view;
    return () => {
      view.destroy();
      ownViewRef.current = null;
      if (viewRef) viewRef.current = null;
    };
  }, [viewRef]);

  useLayoutEffect(() => {
    const view = ownViewRef.current;
    if (!view) return;
    const extensions: Extension[] = [
      FILL_HEIGHT,
      ...getDefaultExtensions({ theme, readOnly: true, basicSetup: plain ? BASIC_SETUP_PLAIN : BASIC_SETUP }),
      swallowModEnter,
    ];
    if (!plain) {
      const lang = langExt[language]?.();
      if (lang) extensions.push(lang);
      extensions.push(voltVarHighlight, varExtension);
    }
    // The pretty string goes straight into the doc; nothing else keeps it.
    const doc = pretty && !plain ? prettyForDisplay(source, language) : source;
    view.setState(EditorState.create({ doc, extensions }));
  }, [source, pretty, language, plain, theme, varExtension]);

  return (
    <>
      <div
        ref={hostRef}
        className={cn(`cm-theme-${theme}`, 'h-full overflow-auto text-13', className)}
        style={{ fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, monospace" }}
      />
      {popupNode}
    </>
  );
}
