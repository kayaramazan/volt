import { describe, expect, it } from 'vitest';
import { DELETE_TEAM_COPY, LEAVE_TEAM_COPY, REMOVE_MEMBER_COPY, deleteWorkspaceConfirm } from './dialog-copy';

describe('dialog copy', () => {
  it('local-only delete keeps the on-this-device wording', () => {
    const s = deleteWorkspaceConfirm('A', false);
    expect(s).toContain('on this device will be removed');
    expect(s).not.toContain('everyone');
  });
  it('synced delete says everyone, 30 days and offline copy', () => {
    const s = deleteWorkspaceConfirm('A', true);
    expect(s).toContain('deleted for everyone on their next sync');
    expect(s).toContain('30 days');
    expect(s).toContain('offline copy');
    expect(s).not.toContain('on this device');
  });
  it('member/team copy no longer claims local copies stay', () => {
    for (const s of [REMOVE_MEMBER_COPY, DELETE_TEAM_COPY, LEAVE_TEAM_COPY]) {
      expect(s).toContain('next sync');
      expect(s).toContain('offline copy');
      expect(s).not.toContain('Local copies');
    }
    expect(DELETE_TEAM_COPY).not.toContain('support');
  });
});
