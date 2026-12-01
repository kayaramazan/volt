import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installIdleCaretBlur, type IdleDoc } from './useIdleCaretBlur';

function setup() {
  const body = {};
  const listeners = new Map<string, Set<() => void>>();
  const input = { tagName: 'INPUT', focus: vi.fn(() => { doc.activeElement = input; }), blur: vi.fn(() => { doc.activeElement = body as never; }) };
  const doc = {
    hidden: false,
    activeElement: input as unknown,
    body,
    addEventListener: (t: string, f: () => void) => { (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(f); },
    removeEventListener: (t: string, f: () => void) => { listeners.get(t)?.delete(f); },
  } as IdleDoc & { activeElement: unknown; hidden: boolean };
  const fire = (t: string) => listeners.get(t)?.forEach((f) => f());
  return { doc, input, fire, listeners };
}

describe('installIdleCaretBlur', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('blurs a focused text field after the quiet period', () => {
    const { doc, input } = setup();
    installIdleCaretBlur(doc, 1000);
    vi.advanceTimersByTime(999);
    expect(input.blur).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(input.blur).toHaveBeenCalledTimes(1);
  });

  it('activity postpones the blur', () => {
    const { doc, input, fire } = setup();
    installIdleCaretBlur(doc, 1000);
    vi.advanceTimersByTime(800);
    fire('keydown');
    vi.advanceTimersByTime(800);
    expect(input.blur).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(input.blur).toHaveBeenCalledTimes(1);
  });

  it('refocuses the parked field on the next keystroke', () => {
    const { doc, input, fire } = setup();
    installIdleCaretBlur(doc, 1000);
    vi.advanceTimersByTime(1100);
    expect(doc.activeElement).not.toBe(input);
    fire('keydown');
    expect(input.focus).toHaveBeenCalledTimes(1);
  });

  it('a pointer press forgets the parked field', () => {
    const { doc, input, fire } = setup();
    installIdleCaretBlur(doc, 1000);
    vi.advanceTimersByTime(1100);
    fire('pointerdown');
    fire('keydown');
    expect(input.focus).not.toHaveBeenCalled();
  });

  it('runs no timer while hidden and cleans up on dispose', () => {
    const { doc, input, fire, listeners } = setup();
    const off = installIdleCaretBlur(doc, 1000);
    doc.hidden = true;
    fire('visibilitychange');
    vi.advanceTimersByTime(5000);
    expect(input.blur).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    off();
    expect([...listeners.values()].every((s) => s.size === 0)).toBe(true);
  });

  it('typing after blur: field is refocused in the keydown capture phase, once, before later keys', () => {
    const { doc, input, fire } = setup();
    installIdleCaretBlur(doc, 1000);
    vi.advanceTimersByTime(1100);
    expect(doc.activeElement).not.toBe(input);
    fire('keydown'); // first key
    expect(doc.activeElement).toBe(input); // focus restored during keydown, so the char is delivered to it
    fire('keydown'); // second key
    expect(input.focus).toHaveBeenCalledTimes(1);
  });

  it('does not steal focus when something else took focus after the blur', () => {
    const { doc, input, fire } = setup();
    installIdleCaretBlur(doc, 1000);
    vi.advanceTimersByTime(1100);
    doc.activeElement = { tagName: 'BUTTON', focus: vi.fn(), blur: vi.fn() } as never;
    fire('keydown');
    expect(input.focus).not.toHaveBeenCalled();
  });
});
