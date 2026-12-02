// Focus return of every Dialog: the opener captured when the dialog opens must
// survive the closing render (Radix asks for the close focus target only after it).
import { describe, expect, it } from 'vitest';

import { closeFocusTargets, openerOnRender, pickFocusTarget } from './Dialog';

const el = (name: string) => ({ name, focus: () => {} }) as unknown as HTMLElement;
const body = el('body');
const doc = (active: HTMLElement) => ({ activeElement: active, body }) as Pick<Document, 'activeElement' | 'body'>;

describe('openerOnRender', () => {
  it('captures the focused element on the opening render and keeps it through the closing render', () => {
    const button = el('button');
    let opener = openerOnRender(false, true, null, doc(button));
    expect(opener).toBe(button);
    // While open, focus moves inside the dialog: the opener is kept.
    opener = openerOnRender(true, true, opener, doc(el('input-in-dialog')));
    expect(opener).toBe(button);
    // Escape: the closing render must not drop it (the old code reset it here).
    opener = openerOnRender(true, false, opener, doc(el('input-in-dialog')));
    expect(opener).toBe(button);
  });

  it('body is never an opener; a reopen captures the new opener', () => {
    expect(openerOnRender(false, true, null, doc(body))).toBeNull();
    const other = el('other');
    expect(openerOnRender(false, true, el('stale'), doc(other))).toBe(other);
  });

  it('no document (non-DOM render): nothing captured', () => {
    expect(openerOnRender(false, true, null, null)).toBeNull();
  });

  it('Escape and Cancel behave the same: any number of closed renders keep the opener until the close focus handler consumes it; an element that is not focusable is never kept', () => {
    const button = el('button');
    let opener = openerOnRender(false, true, null, doc(button));
    for (let i = 0; i < 3; i++) opener = openerOnRender(false, false, opener, doc(el('somewhere-else')));
    expect(opener).toBe(button);
    // The handler in Dialog.tsx nulls the ref after use; the next open captures afresh.
    const next = el('next');
    expect(openerOnRender(false, true, null, doc(next))).toBe(next);
    const plain = { name: 'div-without-focus' } as unknown as HTMLElement;
    expect(openerOnRender(false, true, null, doc(plain))).toBeNull();
  });
});


// Fake elements: only what closeFocusTargets/pickFocusTarget read.
interface FakeEl {
  name: string;
  isConnected: boolean;
  focus(): void;
  closest(sel: string): FakeEl | null;
  getAttribute(n: string): string | null;
}
function fake(name: string, opts: { menu?: FakeEl; dialog?: FakeEl; labelledBy?: string } = {}): FakeEl {
  return {
    name,
    isConnected: true,
    focus: () => {},
    closest: (sel) => (sel.includes('menu') ? (opts.menu ?? null) : sel.includes('dialog') ? (opts.dialog ?? null) : null),
    getAttribute: (n) => (n === 'aria-labelledby' ? (opts.labelledBy ?? null) : null),
  };
}
const asEl = (e: FakeEl) => e as unknown as HTMLElement;

describe('closeFocusTargets / pickFocusTarget (opener gone after Escape)', () => {
  it('menu-opened dialog: the menu item first, then the menu trigger ("More actions")', () => {
    const trigger = fake('more-actions');
    const menu = fake('menu', { labelledBy: 'trigger-1' });
    const item = fake('Mocks…', { menu });
    const doc = { getElementById: (id: string) => (id === 'trigger-1' ? asEl(trigger) : null) };
    const targets = closeFocusTargets(asEl(item), doc, () => undefined);
    expect(targets.map((t) => (t as unknown as FakeEl).name)).toEqual(['Mocks…', 'more-actions']);
    // The menu unmounted: focus goes to the trigger, not body.
    item.isConnected = false;
    expect(pickFocusTarget(targets)).toBe(asEl(trigger));
  });

  it('dialog opened from another dialog that closed: falls back to that dialog’s opener', () => {
    const settingsButton = fake('TopBar settings');
    const settingsDialog = fake('settings-dialog');
    const manageTeams = fake('Manage teams', { dialog: settingsDialog });
    const parents = new Map([[settingsDialog, [asEl(settingsButton)]]]);
    const targets = closeFocusTargets(asEl(manageTeams), null, (d) => parents.get(d as unknown as FakeEl));
    manageTeams.isConnected = false;
    expect(pickFocusTarget(targets)).toBe(asEl(settingsButton));
  });

  it('a plain opener that is still there wins (round-1 behaviour unchanged); nothing connected = no target', () => {
    const button = fake('button');
    const targets = closeFocusTargets(asEl(button), null, () => undefined);
    expect(targets).toEqual([asEl(button)]);
    expect(pickFocusTarget(targets)).toBe(asEl(button));
    button.isConnected = false;
    expect(pickFocusTarget(targets)).toBeNull();
    expect(closeFocusTargets(null, null, () => undefined)).toEqual([]);
  });
});
