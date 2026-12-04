import { describe, expect, it } from 'vitest';

import { CONFLICT_TOOLTIPS, conflictItemLine, conflictMode, conflictsDescription } from './conflict-copy';

describe('conflict copy (DEF-1)', () => {
  it('picks the mode by the replaced test', () => {
    expect(conflictMode(null)).toBe('overwritten');
    expect(conflictMode(['headers'])).toBe('overlap');
  });

  it('describes each mode without contradicting the banner', () => {
    expect(conflictsDescription(['overwritten'])).toMatch(/replaced your edits/);
    expect(conflictsDescription(['overlap', 'overlap'])).toMatch(/Your newer edits replaced/);
    expect(conflictsDescription(['overlap'])).not.toMatch(/overwritten/);
  });

  it('uses the neutral text for a mixed list', () => {
    expect(conflictsDescription(['overwritten', 'overlap'])).toMatch(/Each item says which/);
  });

  it('writes the per-item line and tooltips', () => {
    expect(conflictItemLine('overwritten', 'Ayse')).toBe("Replaced by Ayse's version");
    expect(conflictItemLine('overlap', '')).toBe("Your version is current; a teammate's earlier value is saved");
    expect(CONFLICT_TOOLTIPS.theirs('Ayse')).toBe("Put Ayse's earlier version back and sync it");
  });
});
