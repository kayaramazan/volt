import { describe, expect, it } from 'vitest';
import {
  SECRET_MASK,
  displayHeaderValue,
  looksSecretName,
  maskLiteral,
  maskVariables,
  prepareSnippetInputs,
  sanitizeAuth,
} from './snippet';
import { buildVariableMap, substituteVariables } from '../variables';

describe('docs snippet masking', () => {
  it('detects secret-looking names', () => {
    expect(looksSecretName('Authorization')).toBe(true);
    expect(looksSecretName('X-Api-Key')).toBe(true);
    expect(looksSecretName('Accept')).toBe(false);
  });

  it('keeps templates, masks literals', () => {
    expect(maskLiteral('{{token}}')).toBe('{{token}}');
    expect(maskLiteral('Bearer {{token}}')).toBe('Bearer {{token}}');
    expect(maskLiteral('abc123')).toBe(SECRET_MASK);
    expect(maskLiteral('')).toBe('');
    expect(displayHeaderValue('Authorization', 'Bearer sk-live')).toBe(SECRET_MASK);
    expect(displayHeaderValue('Accept', 'x')).toBe('x');
  });

  it('masks secret variables by flag or name', () => {
    const out = maskVariables([
      { key: 'host', value: 'a.com' },
      { key: 'pw', value: 'hunter2', secret: true },
      { key: 'api_token', value: 'zzz' },
    ]);
    expect(out.map((v) => v.value)).toEqual(['a.com', SECRET_MASK, SECRET_MASK]);
  });

  it('sanitizes literal auth credentials only', () => {
    expect(sanitizeAuth({ type: 'bearer', token: 'real' })).toEqual({ type: 'bearer', token: SECRET_MASK });
    expect(sanitizeAuth({ type: 'bearer', token: '{{t}}' })).toEqual({ type: 'bearer', token: '{{t}}' });
  });

  it('as-written drops variables, resolved substitutes with masks', () => {
    const env = { id: 'e', name: 'dev', variables: [{ key: 'host', value: 'h.io' }, { key: 'k', value: 'v', secret: true }] };
    const chain = [{ id: 'f', variables: [{ key: 'v', value: '1' }], headers: [{ key: 'X-Secret', value: 'lit', enabled: true }] }];
    const draft = { headers: [], auth: { type: 'none' } };
    const w = prepareSnippetInputs(draft, env, chain, 'as-written');
    expect(w.env).toBeNull();
    expect(w.chain[0]!.variables).toEqual([]);
    expect((w.chain[0]!.headers as Array<{ value: string }>)[0]!.value).toBe(SECRET_MASK);

    const r = prepareSnippetInputs(draft, env, chain, 'resolved');
    const map = buildVariableMap({}, r.env, r.chain as never);
    expect(substituteVariables('{{host}}/{{k}}/{{v}}', map)).toBe(`h.io/${SECRET_MASK}/1`);
  });
});
