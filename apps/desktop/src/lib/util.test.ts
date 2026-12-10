import { describe, expect, it } from 'vitest';
import { cn } from './util';

describe('cn', () => {
  it('lets the last conflicting class win', () => {
    expect(cn('p-4', 'p-2')).toBe('p-2');
  });
  it('treats text-13 as a font size, not a colour', () => {
    expect(cn('text-bg', 'text-13')).toBe('text-bg text-13');
    expect(cn('text-13', 'text-error')).toBe('text-13 text-error');
    expect(cn('text-xs', 'text-13')).toBe('text-13');
  });
});
