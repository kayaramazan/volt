import { describe, expect, it } from 'vitest';

import { withoutErrorCode } from './error-text';

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

describe('withoutErrorCode (toast body)', () => {
  it('drops the IPC wrapper and the machine code, keeps the sentence', () => {
    for (const s of [
      'A collection can hold at most 100 mocks.',
      'A mock response body is larger than 128 KB.',
      "A collection's mocks are larger than 512 KB.",
    ]) {
      const raw = new Error(`Error invoking remote method 'collection:update': Error: MOCKS_TOO_LARGE: ${s}`);
      expect(text(withoutErrorCode(raw))).toBe(s);
      expect(text(withoutErrorCode(new Error(`MOCKS_TOO_LARGE: ${s}`)))).toBe(s);
    }
    expect(text(withoutErrorCode('CHAIN_BOARD_TOO_LARGE: Too big.'))).toBe('Too big.');
  });

  it('leaves ordinary messages alone', () => {
    const e = new Error('Network down: retry later');
    expect(withoutErrorCode(e)).toBe(e);
    expect(text(withoutErrorCode(new Error('HTTP: bad')))).toBe('HTTP: bad');
    expect(withoutErrorCode(null)).toBe(null);
  });
});
