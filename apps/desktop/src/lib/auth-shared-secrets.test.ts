import { describe, expect, it } from 'vitest';

import { isTeamWorkspace, literalAuthSecrets, literalHeaderSecrets, sharedSecretWarning } from './auth-shared-secrets';

describe('literalAuthSecrets', () => {
  it('flags typed-in credentials per auth type', () => {
    expect(literalAuthSecrets({ type: 'bearer', token: 'abc' })).toEqual(['Token']);
    expect(literalAuthSecrets({ type: 'basic', username: 'u', password: 'p' })).toEqual(['Password']);
    expect(literalAuthSecrets({ type: 'apiKey', key: 'X-Key', value: 'v' })).toEqual(['Value']);
    expect(
      literalAuthSecrets({ type: 'oauth2', grant: 'password', clientSecret: 's', password: 'p' }),
    ).toEqual(['Client secret', 'Password']);
  });

  it('ignores variables, empty values, non-secret fields and unused grant fields', () => {
    expect(literalAuthSecrets({ type: 'bearer', token: '{{accessToken}}' })).toEqual([]);
    expect(literalAuthSecrets({ type: 'bearer', token: 'Bearer {{t}}' })).toEqual([]);
    expect(literalAuthSecrets({ type: 'bearer', token: '   ' })).toEqual([]);
    expect(literalAuthSecrets({ type: 'basic', username: 'literal-user', password: '' })).toEqual([]);
    expect(
      literalAuthSecrets({ type: 'oauth2', grant: 'client_credentials', clientSecret: '{{s}}', password: 'old' }),
    ).toEqual([]);
    expect(literalAuthSecrets({ type: 'inherit' })).toEqual([]);
    expect(literalAuthSecrets({ type: 'none' })).toEqual([]);
    expect(literalAuthSecrets(undefined)).toEqual([]);
  });
});

describe('isTeamWorkspace', () => {
  const list = { personal: [{ id: 'p1' }], team: [{ id: 't1' }] };
  it('is true only for a workspace in the team list', () => {
    expect(isTeamWorkspace(list, 't1')).toBe(true);
    expect(isTeamWorkspace(list, 'p1')).toBe(false);
    expect(isTeamWorkspace(undefined, 't1')).toBe(false);
    expect(isTeamWorkspace(list, null)).toBe(false);
  });
});

describe('sharedSecretWarning', () => {
  it('names the fields, or returns null when there is nothing to warn about', () => {
    expect(sharedSecretWarning([])).toBeNull();
    expect(sharedSecretWarning(['Token'])).toMatch(/^Token is typed in here/);
    expect(sharedSecretWarning(['Client secret', 'Password'])).toMatch(/^Client secret and Password are/);
  });
});

describe('literalHeaderSecrets (F3-02 chain request overrides)', () => {
  it('names enabled credential headers with a typed-in value, not variables or ordinary headers', () => {
    expect(
      literalHeaderSecrets([
        { key: 'Authorization', value: 'Bearer abc', enabled: true },
        { key: 'X-Api-Key', value: '{{apiKey}}' },
        { key: 'Cookie', value: 'sid=1', enabled: false },
        { key: 'X-Auth-Token', value: 't0k' },
        { key: 'Content-Type', value: 'application/json' },
        { key: 'api-key', value: '  ' },
      ]),
    ).toEqual(['Authorization', 'X-Auth-Token']);
    expect(literalHeaderSecrets(undefined)).toEqual([]);
    expect(sharedSecretWarning(literalHeaderSecrets([{ key: 'Authorization', value: 'x' }]))).toMatch(
      /^Authorization is typed in here/,
    );
  });
});
