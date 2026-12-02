import { describe, it, expect } from 'vitest';
import { scrubVariables } from './scrub-variables';

describe('scrubVariables', () => {
  it('blanks secret values and keeps non-secret values', () => {
    const out = scrubVariables([
      { key: 'token', value: 's3cr3t', secret: true, enabled: true },
      { key: 'host', value: 'example.com' },
      { key: 'flag', value: 'x', secret: false },
    ]);
    expect(out).toEqual([
      { key: 'token', value: '', secret: true, enabled: true },
      { key: 'host', value: 'example.com' },
      { key: 'flag', value: 'x', secret: false },
    ]);
  });

  it('drops localValue from every element', () => {
    const out = scrubVariables([
      { key: 'a', value: 'shared', localValue: 'mine' },
      { key: 'b', value: 'p', secret: true, localValue: 'mine-too' },
    ]);
    expect(out).toEqual([
      { key: 'a', value: 'shared' },
      { key: 'b', value: '', secret: true },
    ]);
  });

  it('returns the same array when nothing needs scrubbing', () => {
    const input = [{ key: 'a', value: '1' }, { key: 's', value: '', secret: true }];
    expect(scrubVariables(input)).toBe(input);
  });

  it('does not mutate the input', () => {
    const input = [{ key: 's', value: 'plain', secret: true }];
    scrubVariables(input);
    expect(input[0]!.value).toBe('plain');
  });

  it('passes through non-arrays and non-object elements', () => {
    expect(scrubVariables(undefined)).toBeUndefined();
    expect(scrubVariables(null)).toBeNull();
    expect(scrubVariables({ a: 1 })).toEqual({ a: 1 });
    expect(scrubVariables(['x', 1, null])).toEqual(['x', 1, null]);
  });

  it('treats any truthy secret flag as secret (misbehaving clients)', () => {
    const out = scrubVariables([
      { key: 's', value: 'v', secret: 'true' },
      { key: 'n', value: 'v', secret: 1 },
      { key: 'f', value: 'v', secret: 'false' },
      { key: 'z', value: 'v', secret: 0 },
    ]) as Array<{ key: string; value: string }>;
    expect(out.map((v) => v.value)).toEqual(['', '', 'v', 'v']);
  });
});
