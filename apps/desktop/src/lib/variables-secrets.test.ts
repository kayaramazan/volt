import { beforeEach, describe, expect, it } from 'vitest';

import { buildVariableMap, findUnsetSecrets, SECRET_PLACEHOLDER, substituteVariables } from './variables';
import { holdSendFor, resetUnsetSecretMemory } from './unset-secrets';

const env = {
  id: 'e1',
  name: 'Dev',
  variables: [
    { key: 'token', value: '', secret: true, localValue: 'mine' },
    { key: 'missing', value: '', secret: true, localValue: null },
    { key: 'host', value: 'shared.test', localValue: 'local.test' },
    { key: 'plain', value: 'p', localValue: null },
  ],
};
const chain = [{ id: 'c1', name: 'API', variables: [{ key: 'colOnly', value: '', secret: true, localValue: 'c-mine' }] }];

describe('F1-04 resolution in the renderer (editor send, saved send, chains, widget)', () => {
  it('uses this device’s value over the shared one in every scope', () => {
    const vars = buildVariableMap({ plain: 'global' }, env, chain);
    expect(substituteVariables('{{token}}|{{host}}|{{plain}}|{{colOnly}}', vars)).toBe('mine|local.test|p|c-mine');
  });

  it('code generation masks secrets', () => {
    const vars = buildVariableMap({}, env, chain, { maskSecrets: true });
    expect(substituteVariables('{{token}} {{colOnly}} {{host}}', vars)).toBe(
      `${SECRET_PLACEHOLDER} ${SECRET_PLACEHOLDER} local.test`,
    );
  });

  it('finds referenced secrets with no value on this device', () => {
    const vars = buildVariableMap({}, env, chain);
    expect(findUnsetSecrets(['Bearer {{missing}} {{token}}', '{{host}}'], vars)).toEqual(['missing']);
  });
});

describe('unset-secret strip', () => {
  beforeEach(() => resetUnsetSecretMemory());

  it('holds the first send per variable, then lets sends through', () => {
    expect(holdSendFor([])).toEqual([]);
    expect(holdSendFor(['a'])).toEqual(['a']);
    expect(holdSendFor(['a'])).toEqual([]);
    expect(holdSendFor(['a', 'b'])).toEqual(['b']);
  });

  it('stays bounded', () => {
    for (let i = 0; i < 500; i++) holdSendFor([`v${i}`]);
    // Memory was cleared once full, so an early name is held again.
    expect(holdSendFor(['v0'])).toEqual(['v0']);
  });
});
