import { describe, expect, it } from 'vitest';

import { auditActionLabel } from './audit-label';

describe('auditActionLabel', () => {
  it('turns an action name into a sentence', () => {
    expect(auditActionLabel('MEMBER_INVITED')).toBe('Member invited');
    expect(auditActionLabel('COMPANY_OWNERSHIP_TRANSFERRED')).toBe('Company ownership transferred');
  });

  it('uses the overrides for awkward names', () => {
    expect(auditActionLabel('BILLING_CANCELED')).toBe('Subscription canceled');
    expect(auditActionLabel('ADMIN_JOINED_TEAM')).toBe('Admin joined the team');
  });

  it('keeps an empty or odd value readable', () => {
    expect(auditActionLabel('')).toBe('');
    expect(auditActionLabel('X')).toBe('X');
  });
});
