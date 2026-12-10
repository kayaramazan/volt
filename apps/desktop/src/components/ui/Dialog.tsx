import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

import { cn } from '@/lib/util';

/** Clears a stale body pointer-events:none when no modal layer is open any more. */
export function restoreBodyPointerEvents() {
  if (typeof document === 'undefined') return;
  if (document.body.style.pointerEvents !== 'none') return;
  if (document.querySelector('[role="dialog"][data-state="open"], [role="listbox"][data-state="open"]')) return;
  document.body.style.pointerEvents = '';
}

/**
 * The element focus returns to when a dialog closes: the focused element at
 * the render that opens it; unchanged while open and while closing.
 */
export function openerOnRender(
  wasOpen: boolean,
  open: boolean,
  current: HTMLElement | null,
  doc: Pick<Document, 'activeElement' | 'body'> | null,
): HTMLElement | null {
  if (!open || wasOpen) return current;
  const a = doc?.activeElement;
  return a && a !== doc.body && typeof (a as HTMLElement).focus === 'function' ? (a as HTMLElement) : null;
}

type FocusEl = HTMLElement & Partial<Pick<Element, 'closest' | 'getAttribute'>>;

/**
 * Close focus targets for an opener, in order: the opener itself, then what
 * stands in for it once it is gone. An opener inside a dropdown menu (the
 * menu unmounts when an item opens a dialog) falls back to the menu's trigger
 * ("More actions"); an opener inside another dialog that closed (Settings ->
 * "Manage teams") falls back to that dialog's own targets. Lookups happen at
 * open time, while the menu or the first dialog is still in the DOM.
 */
export function closeFocusTargets(
  opener: HTMLElement | null,
  doc: Pick<Document, 'getElementById'> | null,
  openersOf: (dialog: Element) => HTMLElement[] | undefined,
): HTMLElement[] {
  if (!opener) return [];
  const el = opener as FocusEl;
  const out: HTMLElement[] = [opener];
  const menu = el.closest?.('[role="menu"]');
  const triggerId = menu?.getAttribute('aria-labelledby');
  const trigger = triggerId && doc ? doc.getElementById(triggerId) : null;
  if (trigger && trigger !== opener) out.push(trigger);
  const dialog = el.closest?.('[role="dialog"]');
  if (dialog) for (const t of openersOf(dialog) ?? []) if (!out.includes(t)) out.push(t);
  return out;
}

/** First target still in the document. */
export function pickFocusTarget(targets: readonly HTMLElement[]): HTMLElement | null {
  return targets.find((t) => t.isConnected) ?? null;
}

// Open dialog content element -> its close focus targets, so a dialog opened
// from inside it can fall back to them. Weak: an entry goes with its element.
const dialogTargets = new WeakMap<Element, HTMLElement[]>();

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  children: ReactNode;
  className?: string;
  /** Icon tile shown left of the title. */
  icon?: ReactNode;
  /** Pinned action bar under the (scrollable) body. A form's submit button goes here with `form="<id>"`. */
  footer?: ReactNode;
  /** Disable close on overlay click + escape. Useful for forms that need explicit close. */
  modal?: boolean;
}

/**
 * Centered dialog with backdrop, title, description, body. Wraps Radix
 * for a11y + focus trap.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  icon,
  footer,
  modal = false,
}: DialogProps) {
  // Radix only restores focus to a <Dialog.Trigger>; these dialogs are opened
  // from arbitrary buttons, so remember the opener ourselves. Captured during
  // the render that opens the dialog, i.e. before it moves focus into itself.
  // Kept through the closing render: Radix asks for the close focus target
  // (onCloseAutoFocus) only after that render, when the content unmounts.
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  openerRef.current = openerOnRender(
    wasOpenRef.current,
    open,
    openerRef.current,
    typeof document === 'undefined' ? null : document,
  );
  // Fallbacks are resolved on the opening render too (the menu or parent
  // dialog is gone by close time). Cleared once used, so a closed dialog
  // holds no element.
  const targetsRef = useRef<HTMLElement[]>([]);
  if (open && !wasOpenRef.current) {
    targetsRef.current =
      typeof document === 'undefined'
        ? []
        : closeFocusTargets(openerRef.current, document, (d) => dialogTargets.get(d));
  }
  wasOpenRef.current = open;

  // Safety net: nested Radix layers (a Select inside a Dialog) can leave
  // body.pointer-events:none behind when both close in one tick. After this
  // dialog closes or unmounts, restore it unless another dialog is still open.
  useEffect(
    () => () => {
      setTimeout(() => restoreBodyPointerEvents(), 0);
    },
    [],
  );

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(v) => {
        // Escape (or an outside press) while a Select popover is open belongs to the
        // popover: both layers see the same keydown, so skip the dialog's close here.
        if (!v && document.querySelector('.volt-select-content[data-state="open"]')) return;
        onOpenChange(v);
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/70 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2',
            // Bound to the viewport so tall content never overflows off-screen.
            // Internal layout is a flex column so the title stays pinned and
            // the children area becomes the scrollable region.
            'flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg border border-border bg-bg-elevated shadow-xl',
            'data-[state=open]:animate-in data-[state=closed]:animate-out',
            // The content itself takes focus when a non-focusable spot is clicked; no ring for that.
            'outline-none',
            className,
          )}
          onPointerDownOutside={modal ? (e) => e.preventDefault() : undefined}
          onCloseAutoFocus={(e) => {
            restoreBodyPointerEvents();
            const target = pickFocusTarget(targetsRef.current);
            openerRef.current = null;
            targetsRef.current = [];
            if (target) {
              e.preventDefault();
              target.focus();
            }
          }}
          onEscapeKeyDown={modal ? (e) => e.preventDefault() : undefined}
          // Focus the element marked data-autofocus (e.g. Cancel on a confirm)
          // instead of the corner X. Dialogs must not use the autoFocus prop for
          // this: React focuses at mount, so the focus trap would remember an
          // element inside the dialog and could not restore the opener on close.
          onOpenAutoFocus={(e) => {
            if (e.target instanceof Element) dialogTargets.set(e.target, targetsRef.current);
            const el = (e.target as HTMLElement | null)?.querySelector<HTMLElement>('[data-autofocus]');
            if (el) {
              e.preventDefault();
              el.focus();
            }
          }}
        >
          {title && (
            <div
              className={cn(
                'flex flex-shrink-0 gap-3 border-b border-border px-5',
                icon ? 'py-4' : 'py-3',
                // A lone title sits level with the icon tile.
                icon && !description ? 'items-center' : 'items-start',
              )}
            >
              {icon && (
                <span
                  aria-hidden
                  className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg border border-border bg-bg text-accent"
                >
                  {icon}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="text-sm font-semibold text-text">
                  {title}
                </DialogPrimitive.Title>
                {description && (
                  <DialogPrimitive.Description className="mt-0.5 text-xs text-text-muted">
                    {description}
                  </DialogPrimitive.Description>
                )}
              </div>
              <DialogPrimitive.Close
                className="-mr-1 -mt-1 flex-shrink-0 self-start rounded p-1 text-text-muted hover:bg-bg hover:text-text"
                aria-label="Close"
              >
                <X size={14} />
              </DialogPrimitive.Close>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
          {footer && (
            <div className="flex flex-shrink-0 items-center justify-between gap-3 rounded-b-lg border-t border-border bg-bg/50 px-5 py-3">
              {footer}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
