import { describe, expect, it } from 'vitest';
import type { AccountPlan, WorkspaceAccount } from '@volt/shared';

import {
  accountEntry,
  companyErrorText,
  companyRow,
  graceStripText,
  limitAction,
  limitErrorText,
  nearLimitText,
  parseVoltError,
  personalRow,
  planStrips,
  readOnlyStripText,
  refusalStripText,
  scopeLimits,
  stateSuffix,
  syncTooltipPlanLine,
  trialAccounts,
  trialEndingSoon,
  trialEndedUnpaid,
  workspaceScope,
  type PlanStatus,
} from './plan';
import { inviteErrorMessage } from './invite-errors';
import { teamAdminErrorMessage } from './team-permissions';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const p = (over: Partial<AccountPlan> = {}): AccountPlan => ({ plan: 'FREE', state: 'active', graceUntil: null, ...over });
const acct = (personal: Partial<AccountPlan> = {}, company?: Partial<AccountPlan> & { role: 'OWNER' | 'ADMIN' | 'MEMBER' }): WorkspaceAccount => ({
  personal: p(personal),
  ...(company ? { company: { id: 'c1', name: 'Acme', ...p({ plan: 'BUSINESS', ...company }), role: company.role } } : {}),
});

describe('plan rows and suffixes (A1)', () => {
  it('rows', () => {
    expect(personalRow(acct({ plan: 'PRO' }))).toBe('Personal · Pro');
    expect(companyRow(acct({}, { role: 'ADMIN' }))).toBe('Acme · Business · Admin');
    expect(companyRow(acct())).toBeNull();
  });

  it.each([
    [p({ state: 'trial', trialEndsAt: '2026-12-10T12:00:00Z' }), /^Trial ends /],
    [p({ state: 'grace', graceUntil: '2026-12-17T12:00:00Z' }), /^Payment failed\. Editing stays on until /],
    [p({ state: 'restricted' }), /^Read-only$/],
    [p({ endsAt: '2026-12-10T12:00:00Z' }), /^Ends /],
  ])('suffix %#', (plan, re) => {
    expect(stateSuffix(plan, 'en-US')).toMatch(re);
  });

  it('no suffix for a plain active plan', () => expect(stateSuffix(p())).toBeNull());

  it('restricted follows readOnlyOverflow (UI D5): growth-only wording when it is false', () => {
    expect(stateSuffix(p({ plan: 'PRO', state: 'restricted', readOnlyOverflow: true }))).toBe('Read-only');
    expect(stateSuffix(p({ plan: 'BUSINESS', state: 'restricted', readOnlyOverflow: false }))).toBe(
      'Plan ended. Free limits apply to new items; editing still works',
    );
    expect(stateSuffix(p({ plan: 'TEAM_LEGACY_PRO', state: 'restricted', readOnlyOverflow: false }))).toMatch(/Team Free limits/);
  });
});

describe('entry button per role (A1 table)', () => {
  it.each([
    [acct({}, { role: 'OWNER' }), 'Manage billing in browser', '/account/billing/'],
    [acct({}, { role: 'ADMIN' }), 'Manage company in browser', '/account/'],
    [acct(), 'Upgrade in browser', '/account/billing/'],
    [acct({ plan: 'PRO' }), 'Manage plan in browser', '/account/billing/'],
  ])('%#', (a, label, to) => {
    expect(accountEntry(a, NOW)).toEqual({ kind: 'button', label, to });
  });

  it('member gets the note; owner in the last 3 trial days gets "Choose a plan"', () => {
    expect(accountEntry(acct({}, { role: 'MEMBER' }), NOW).kind).toBe('note');
    const a = acct({}, { role: 'OWNER', state: 'trial', trialEndsAt: day(2) });
    expect(trialEndingSoon(a.company!, NOW)).toBe(true);
    expect(accountEntry(a, NOW)).toMatchObject({ label: 'Choose a plan' });
    expect(trialEndingSoon(p({ state: 'trial', trialEndsAt: day(5) }), NOW)).toBe(false);
  });
});

describe('errors (A2 hit, A5)', () => {
  it('parses code, message and details; old parsers ignore the details line', () => {
    const err = new Error(
      'VOLT_ERR:PLAN_LIMIT_EXCEEDED|Plan limit reached\nVOLT_DETAILS:{"limit":"seats","max":5,"used":5,"plan":"BUSINESS"}',
    );
    expect(parseVoltError(err)).toEqual({
      code: 'PLAN_LIMIT_EXCEEDED',
      message: 'Plan limit reached',
      details: { limit: 'seats', max: 5, used: 5, plan: 'BUSINESS' },
    });
    expect(inviteErrorMessage(err)).toBe('Plan limit reached');
    expect(teamAdminErrorMessage(err, 'x')).toBe('Plan limit reached');
    expect(parseVoltError(new Error('boom'))).toEqual({ code: null, message: 'boom', details: null });
  });

  it('company errors use the server extra field (A5)', () => {
    const raw = (code: string, details: object) => new Error(`VOLT_ERR:${code}|x\nVOLT_DETAILS:${JSON.stringify(details)}`);
    const e = (code: string, details: object) => parseVoltError(raw(code, details));
    expect(companyErrorText(e('ALREADY_IN_COMPANY', { company: 'Acme' }))).toMatch(/^You're already in Acme\. /);
    expect(companyErrorText(e('GUEST_NOT_ALLOWED', { name: 'Ada' }))).toBe("Ada is in another company and can't be added as a guest.");
    expect(companyErrorText(parseVoltError(new Error('VOLT_ERR:COMPANY_ROLE|x')))).toBe('Only company owners and admins can create teams.');
    expect(teamAdminErrorMessage(raw('GUEST_NOT_ALLOWED', { name: 'Ada' }), 'f')).toMatch(/^Ada is in another company/);
    expect(companyErrorText(parseVoltError(new Error('VOLT_ERR:OTHER|x')))).toBeNull();
  });

  it('limit text per key and scope', () => {
    expect(limitErrorText({ limit: 'seats', max: 5 }, 'f')).toBe('No free seats. All 5 seats are in use, including pending invites.');
    expect(limitErrorText({ limit: 'workspaces', max: 3 }, 'f')).toBe("You've reached your plan's limit of 3 workspaces.");
    expect(limitErrorText({ limit: 'workspaces', max: 100 }, 'f', 'company')).toBe('Your company has reached its limit of 100 workspaces.');
    expect(limitErrorText({ limit: 'teams', max: 10 }, 'f')).toBe('Your company has reached its limit of 10 teams.');
    expect(limitErrorText(null, 'fallback')).toBe('fallback');
  });

  it('limit action: owner/individual button, others a note', () => {
    expect(limitAction('seats', acct({}, { role: 'OWNER' }), 'company')).toMatchObject({ label: 'Add seats in browser' });
    expect(limitAction('seats', acct({}, { role: 'ADMIN' }), 'company')).toEqual({ kind: 'note', text: 'Ask a company owner to add seats.' });
    expect(limitAction('workspaces', acct({}, { role: 'MEMBER' }), 'company')).toEqual({ kind: 'note', text: 'Ask a company owner to upgrade.' });
    expect(limitAction('workspaces', acct(), 'personal')).toMatchObject({ label: 'Upgrade in browser' });
    expect(limitAction('workspaces', null, 'personal')).toBeNull();
  });
});

describe('near-limit lines (A2)', () => {
  it('only at 90% or more of a known finite cap', () => {
    expect(nearLimitText('requests', 449, 500)).toBeNull();
    expect(nearLimitText('requests', 450, 500)).toBe('450 of 500 requests in this workspace.');
    expect(nearLimitText('workspaces', 3, 3)).toBe("You're using 3 of 3 workspaces.");
    expect(nearLimitText('mocks', 99, Infinity)).toBeNull();
    expect(nearLimitText('chains', 9, null)).toBeNull();
  });
});

describe('workspace scope and strips (A2/A3/A4)', () => {
  const list = {
    personal: [
      { id: 'p1', ownerTeamId: null, planReadOnly: false },
      { id: 'p4', ownerTeamId: null, planReadOnly: true },
    ],
    team: [
      { id: 't1', ownerTeamId: 'T', role: 'EDITOR', planReadOnly: false },
      { id: 'tv', ownerTeamId: 'T', role: 'VIEWER', planReadOnly: true },
    ],
  };
  const status = (account: WorkspaceAccount, refused: PlanStatus['refused'] = []): PlanStatus => ({
    account,
    refused,
    pending: { count: 0, workspaceIds: [] },
  });

  it('scope: personal plan for personal workspaces, company for team; none for a legacy team', () => {
    const a = acct({}, { role: 'OWNER' });
    expect(workspaceScope(a, list.personal[0])).toMatchObject({ kind: 'personal' });
    expect(workspaceScope(a, list.team[0])).toMatchObject({ kind: 'company', role: 'OWNER' });
    expect(workspaceScope(acct(), list.team[0])).toBeNull();
    expect(scopeLimits(workspaceScope(acct({ plan: 'PRO', state: 'restricted' }), list.personal[0]))?.workspaces).toBe(3);
  });

  it('nothing for an active account with nothing refused, or no account (old server)', () => {
    expect(planStrips(status(acct()), list, 'p1')).toEqual([]);
    expect(planStrips(null, list, 'p1')).toEqual([]);
    expect(planStrips({ ...status(acct()), account: null }, list, 'p4')).toEqual([]);
  });

  it('read-only, grace and refusals; a real viewer never gets the plan read-only strip', () => {
    expect(planStrips(status(acct()), list, 'p4')).toEqual(['readonly']);
    expect(planStrips(status(acct({}, { role: 'OWNER' })), list, 'tv')).toEqual([]);
    const grace = acct({ plan: 'PRO', state: 'grace', graceUntil: day(14) });
    expect(planStrips(status(grace), list, 'p1')).toEqual(['grace']);
    const refused = status(acct(), [{ workspaceId: 'p1', count: 2, limits: { requestsPerWorkspace: 500 } }]);
    expect(planStrips(refused, list, 'p1')).toEqual(['refused']);
    expect(planStrips(refused, list, 'p4')).toEqual(['readonly']);
  });

  it('strip copy', () => {
    expect(refusalStripText(2, { requestsPerWorkspace: 500, chainBoardsPerWorkspace: 10 }, true)).toBe(
      '2 items stay on this device only. Plan limits reached: 500 requests, 10 chains. They sync again once there is room.',
    );
    expect(refusalStripText(1, { mocksPerCollection: 20 }, false)).toBe(
      '1 item stays on this device only. Plan limits reached: 20 mocks. Ask a company owner to raise the limit. They sync again once there is room.',
    );
    expect(syncTooltipPlanLine(3)).toBe('3 items stay on this device (plan limit)');
    expect(readOnlyStripText({ kind: 'personal', plan: p({ plan: 'PRO', state: 'restricted' }) })).toBe(
      'This workspace is read-only because your plan allows 3 workspaces and it is not among the oldest 3. Nothing was deleted.',
    );
    expect(readOnlyStripText({ kind: 'company', plan: p({ plan: 'BUSINESS' }), role: 'OWNER' })).toMatch(/Renew to edit again\.$/);
    expect(readOnlyStripText({ kind: 'company', plan: p({ plan: 'BUSINESS' }), role: 'MEMBER' })).toMatch(/Ask a company owner to renew\.$/);
  });

  it('grace copy: payment failed vs trial ended unpaid', () => {
    const paid = p({ plan: 'PRO', state: 'grace', graceUntil: day(10) });
    expect(graceStripText({ kind: 'personal', plan: paid }, 'en-US')).toMatch(/^Payment failed\. You can keep editing until /);
    const trial = p({ plan: 'BUSINESS', state: 'grace', trialEndsAt: day(-1), graceUntil: day(13) });
    expect(trialEndedUnpaid(trial)).toBe(true);
    expect(graceStripText({ kind: 'company', plan: trial, role: 'ADMIN' }, 'en-US')).toMatch(
      /^Your trial ended\. Choose a plan by .+ Ask a company owner to update the payment method\.$/,
    );
  });

  it('trial accounts have stable per-account keys', () => {
    const a = acct({ state: 'trial' }, { role: 'OWNER', state: 'trial' });
    expect(trialAccounts(a, 'u@x').map((t) => t.key)).toEqual(['personal:u@x', 'company:c1']);
    expect(trialAccounts(acct(), 'u@x')).toEqual([]);
  });
});
