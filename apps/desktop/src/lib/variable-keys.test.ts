import { describe, expect, it } from 'vitest';
import { duplicateVariableKeys } from './variable-keys';

describe('duplicateVariableKeys', () => {
  it('lists repeated names once, ignoring blanks and padding', () => {
    expect(duplicateVariableKeys([{ key: 'a' }, { key: ' a ' }, { key: 'a' }, { key: '' }, { key: '' }, { key: 'b' }])).toEqual(['a']);
  });
  it('is empty when names are unique', () => {
    expect(duplicateVariableKeys([{ key: 'a' }, { key: 'b' }])).toEqual([]);
  });
});
