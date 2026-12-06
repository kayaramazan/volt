import { describe, expect, it } from 'vitest';
import { prettyBody, readExample } from './example';
import { SECRET_MASK } from './snippet';

describe('readExample', () => {
  it('pretty-prints JSON, reads tuple headers, masks secret header values', () => {
    const v = readExample({
      id: 'e',
      name: 'OK',
      response: {
        ok: true,
        statusCode: 201,
        contentType: 'application/json',
        headers: [['Content-Type', 'application/json'], ['Set-Cookie', 'sid=1']],
        bodyText: '{"a":1}',
      },
    });
    expect(v.status).toBe(201);
    expect(v.body).toBe('{\n  "a": 1\n}');
    expect(v.headers).toEqual([['Content-Type', 'application/json'], ['Set-Cookie', SECRET_MASK]]);
    expect(v.error).toBeNull();
  });
  it('handles errors and missing responses', () => {
    expect(readExample({ id: 'x', name: 'n', response: { ok: false, errorMessage: 'boom' } }).error).toBe('boom');
    const none = readExample({ id: 'x', name: 'n' });
    expect(none.status).toBeNull();
    expect(none.error).toBeNull();
  });
  it('leaves invalid JSON as is', () => {
    expect(prettyBody('{oops', 'application/json')).toBe('{oops');
  });
});
