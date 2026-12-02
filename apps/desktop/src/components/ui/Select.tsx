import { forwardRef, useEffect, useState } from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from '@/lib/util';
import { restoreBodyPointerEvents } from './Dialog';

export interface SelectOption {
  value: string;
  label: string;
  /** Extra classes for this option's text, e.g. an HTTP method colour. */
  className?: string;
}

interface SelectProps {
  value?: string;
  /**
   * Mirrors the native `<select>` change event shape so call sites can keep
   * reading `e.target.value`.
   */
  onChange?: (event: { target: { value: string } }) => void;
  options: SelectOption[];
  disabled?: boolean;
  /** Classes for the trigger button (width, font, colour…). */
  className?: string;
  title?: string;
  placeholder?: string;
  /**
   * `default` is the bordered form control. `ghost` is a compact, borderless
   * trigger for toolbars and inline table cells.
   */
  variant?: 'default' | 'ghost';
  'aria-label'?: string;
}

// Radix Select reserves "" for "no value", but several call sites use "" as a
// real option ("No environment", "Pick request…"). Map it to a sentinel.
const EMPTY = '__volt_empty__';
const toRadix = (v: string) => (v === '' ? EMPTY : v);
const fromRadix = (v: string) => (v === EMPTY ? '' : v);

/**
 * Themed dropdown built on Radix Select: keyboard navigation, typeahead and
 * screen-reader support, but rendered in the app's own palette rather than
 * the OS menu.
 */
export const Select = forwardRef<HTMLButtonElement, SelectProps>(
  (
    {
      value,
      onChange,
      options,
      disabled,
      className,
      title,
      placeholder,
      variant = 'default',
      'aria-label': ariaLabel,
    },
    ref,
  ) => {
    const selected = options.find((o) => o.value === (value ?? ''));
    const [open, setOpen] = useState(false);

    // Escape closes only this popover. Inside a Dialog both layers would
    // otherwise react to the same keydown (the dialog closes and leaves
    // body pointer-events locked). The listener exists only while open.
    useEffect(() => {
      if (!open) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        setOpen(false);
      };
      window.addEventListener('keydown', onKey, true);
      return () => window.removeEventListener('keydown', onKey, true);
    }, [open]);

    return (
      <SelectPrimitive.Root
        value={value === undefined ? undefined : toRadix(value)}
        onValueChange={(v) => onChange?.({ target: { value: fromRadix(v) } })}
        disabled={disabled}
        open={open}
        onOpenChange={setOpen}
      >
        <SelectPrimitive.Trigger
          ref={ref}
          title={title}
          aria-label={ariaLabel}
          className={cn(
            'group inline-flex items-center justify-between gap-1.5 text-left outline-none transition-colors',
            'disabled:cursor-not-allowed disabled:opacity-50',
            variant === 'default' && [
              'h-8 w-full rounded-md border border-border bg-bg-elevated pl-2.5 pr-2 text-13 text-text',
              'hover:border-text-muted/40',
              'focus-visible:border-accent focus-visible:ring-1 focus-visible:ring-accent',
              'data-[state=open]:border-accent data-[state=open]:ring-1 data-[state=open]:ring-accent',
            ],
            variant === 'ghost' && [
              'h-6 rounded px-1.5 text-[11px] text-text-muted',
              'hover:bg-bg-elevated hover:text-text',
              'focus-visible:ring-1 focus-visible:ring-accent',
              'data-[state=open]:bg-bg-elevated data-[state=open]:text-text',
            ],
            className,
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            <SelectPrimitive.Value placeholder={placeholder}>
              {selected?.label}
            </SelectPrimitive.Value>
          </span>
          <SelectPrimitive.Icon asChild>
            <ChevronDown
              size={variant === 'ghost' ? 12 : 14}
              className="flex-shrink-0 text-text-muted transition-transform duration-150 group-data-[state=open]:rotate-180"
            />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>

        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            position="popper"
            onCloseAutoFocus={() => setTimeout(restoreBodyPointerEvents, 0)}
            sideOffset={4}
            collisionPadding={8}
            className={cn(
              'volt-select-content z-[60] overflow-hidden rounded-lg border border-border bg-bg-elevated p-1 shadow-xl shadow-black/20',
              'min-w-[var(--radix-select-trigger-width)] max-h-[min(var(--radix-select-content-available-height),320px)]',
            )}
          >
            <SelectPrimitive.ScrollUpButton className="flex h-5 items-center justify-center text-text-muted">
              <ChevronUp size={12} />
            </SelectPrimitive.ScrollUpButton>
            <SelectPrimitive.Viewport>
              {options.map((opt) => (
                <SelectPrimitive.Item
                  key={opt.value}
                  value={toRadix(opt.value)}
                  className={cn(
                    'relative flex cursor-pointer select-none items-center rounded-md py-1.5 pl-7 pr-3 text-13 text-text outline-none',
                    'data-[highlighted]:bg-accent/15 data-[highlighted]:text-text',
                    'data-[state=checked]:font-medium',
                    'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
                  )}
                >
                  <SelectPrimitive.ItemIndicator className="absolute left-2 inline-flex items-center text-accent">
                    <Check size={13} strokeWidth={2.5} />
                  </SelectPrimitive.ItemIndicator>
                  <SelectPrimitive.ItemText>
                    <span className={opt.className}>{opt.label}</span>
                  </SelectPrimitive.ItemText>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.Viewport>
            <SelectPrimitive.ScrollDownButton className="flex h-5 items-center justify-center text-text-muted">
              <ChevronDown size={12} />
            </SelectPrimitive.ScrollDownButton>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
    );
  },
);
Select.displayName = 'Select';
