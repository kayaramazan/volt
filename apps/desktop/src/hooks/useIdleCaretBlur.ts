// A focused text field makes Chromium blink its caret twice a second, which
// wakes the renderer, GPU and browser processes for a full frame each time
// (measured: ~20 frames / 10 s on the idle sign-in screen). After a quiet
// period the field is parked: blurred, and re-focused by the next keystroke so
// typing still lands in it. Nothing runs while the window is hidden.

import { useEffect } from 'react';

export const IDLE_CARET_MS = 30_000;

interface FocusableLike {
  focus(): void;
  blur(): void;
  tagName?: string;
  isContentEditable?: boolean;
}

export interface IdleDoc {
  readonly hidden: boolean;
  readonly activeElement: FocusableLike | null;
  readonly body: unknown;
  addEventListener(type: string, fn: () => void, capture?: boolean): void;
  removeEventListener(type: string, fn: () => void, capture?: boolean): void;
}

function isTextField(el: FocusableLike | null): el is FocusableLike {
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA';
}

/** Returns a disposer. Exported for tests (no DOM needed). */
export function installIdleCaretBlur(doc: IdleDoc, ms = IDLE_CARET_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let parked: FocusableLike | null = null;
  let lastActivity = Date.now();

  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const arm = (delay: number) => {
    clear();
    if (doc.hidden) return;
    timer = setTimeout(check, delay);
  };
  const check = () => {
    timer = null;
    const quiet = Date.now() - lastActivity;
    if (quiet < ms) return arm(ms - quiet);
    const el = doc.activeElement;
    if (isTextField(el)) {
      parked = el;
      el.blur();
    }
    // Nothing to park: no timer until the next activity re-arms it.
  };
  const onActivity = () => {
    lastActivity = Date.now();
    if (timer === null) arm(ms);
  };
  const onKey = () => {
    // A parked field gets its focus back before the key is delivered.
    if (parked && doc.activeElement === doc.body) parked.focus();
    parked = null;
    onActivity();
  };
  const onPointer = () => {
    parked = null; // a click chooses its own focus target
    onActivity();
  };
  const onVisibility = () => {
    if (doc.hidden) clear();
    else {
      lastActivity = Date.now();
      arm(ms);
    }
  };

  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', onPointer, true);
  doc.addEventListener('focusin', onActivity, true);
  doc.addEventListener('visibilitychange', onVisibility);
  arm(ms);
  return () => {
    clear();
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', onPointer, true);
    doc.removeEventListener('focusin', onActivity, true);
    doc.removeEventListener('visibilitychange', onVisibility);
  };
}

export function useIdleCaretBlur(ms = IDLE_CARET_MS) {
  useEffect(() => installIdleCaretBlur(document as unknown as IdleDoc, ms), [ms]);
}
