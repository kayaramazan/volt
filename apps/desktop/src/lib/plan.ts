// F8-07 plan UI: pure helpers and copy (docs/decisions/F8-ui.md Part A).
// No React, no timers: every date is formatted once at render, never counted
// down. Data comes from the sync status `plan` field (account object cached
// from GET /api/workspaces, refusal records) and the local workspace list.

import {
  PLANS,
  PLAN_NEAR_LIMIT_RATIO,
  type AccountPlan,
  type CompanyRole,
  type PlanTierName,
  type SyncRowLimitKey,
  type WorkspaceAccount,
} from '@volt/shared';

export type AccountPath = '/account/' | '/account/billing/';

/** Desktop-only `plan` field of the sync status (engine getPlanStatus). */
export interface PlanStatus {
  account: WorkspaceAccount | null;
  refused: Array<{ workspaceId: string; count: number; limits: Partial<Record<SyncRowLimitKey, number>> }>;
  pending: { count: number; workspaceIds: string[] };
}

export function planStatusOf(syncStatus: unknown): PlanStatus | null {
  const p = (syncStatus as { plan?: PlanStatus | null } | undefined)?.plan;
  return p ?? null;
}

const DAY = 86_400_000;

export const PLAN_LABEL: Record<string, string> = {
  FREE: 'Free',
  PRO: 'Pro',
  BUSINESS: 'Business',
  TEAM_LEGACY_FREE: 'Team Free',
  TEAM_LEGACY_PRO: 'Team Pro',
};
export const planLabel = (plan: string) => PLAN_LABEL[plan] ?? plan;

const ROLE_LABEL: Record<CompanyRole, string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member' };

/** "Dec 10" in the user's locale. */
export function fmtDate(iso: string | null | undefined, locale?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

/** Settings suffix after the plan name (A1); null when there is nothing to say. */
export function stateSuffix(p: AccountPlan, locale?: string): string | null {
  switch (p.state) {
    case 'trial':
      return p.trialEndsAt ? `Trial ends ${fmtDate(p.trialEndsAt, locale)}` : 'Trial';
    case 'grace':
      return `Payment failed. Editing stays on until ${fmtDate(p.graceUntil, locale)}`;
    case 'restricted': {
      // UI D5: never-paid accounts only stop growing; read-only needs overflow.
      // Older servers omit the flag: keep the spec's `Read-only`.
      if (p.readOnlyOverflow !== false) return 'Read-only';
      const def = PLANS[p.plan as PlanTierName];
      const fallback = planLabel(def ? def.restrictedTo : 'FREE');
      return `Plan ended. ${fallback} limits apply to new items; editing still works`;
    }
    default:
      return p.endsAt ? `Ends ${fmtDate(p.endsAt, locale)}` : null;
  }
}

export function personalRow(a: WorkspaceAccount): string {
  return `Personal · ${planLabel(a.personal.plan)}`;
}

export function companyRow(a: WorkspaceAccount): string | null {
  const c = a.company;
  return c ? `${c.name} · ${planLabel(c.plan)} · ${ROLE_LABEL[c.role]}` : null;
}

/** Trial in its last 3 days (checked when the list refreshes, never on a timer). */
export function trialEndingSoon(p: AccountPlan, now = Date.now()): boolean {
  if (p.state !== 'trial' || !p.trialEndsAt) return false;
  return new Date(p.trialEndsAt).getTime() - now <= 3 * DAY;
}

/** The entry button (A1 table), or a muted note for company members. */
export type PlanEntry = { kind: 'button'; label: string; to: AccountPath } | { kind: 'note'; text: string };

/** UI D4: teams without a company (legacy plans), shown to their owners. */
export const LEGACY_TEAM_LINE = 'Your team plan and billing are managed in the browser.';
export const LEGACY_TEAM_ENTRY = { kind: 'button', label: 'Manage in browser', to: '/account/' } as const satisfies PlanEntry;

export const MEMBER_NOTE = "Plan and billing are managed by your company's owners and admins.";

/** Company role decides when the user is in a company; otherwise the personal plan. */
export function accountEntry(a: WorkspaceAccount, now = Date.now()): PlanEntry {
  const c = a.company;
  if (c) {
    if (c.role === 'OWNER')
      return { kind: 'button', label: trialEndingSoon(c, now) ? 'Choose a plan' : 'Manage billing in browser', to: '/account/billing/' };
    if (c.role === 'ADMIN') return { kind: 'button', label: 'Manage company in browser', to: '/account/' };
    return { kind: 'note', text: MEMBER_NOTE };
  }
  return personalEntry(a);
}

export function personalEntry(a: WorkspaceAccount): PlanEntry {
  return a.personal.plan === 'FREE'
    ? { kind: 'button', label: 'Upgrade in browser', to: '/account/billing/' }
    : { kind: 'button', label: 'Manage plan in browser', to: '/account/billing/' };
}

// ─────────────────────────────────────────────────────────
// Which account a workspace belongs to
// ─────────────────────────────────────────────────────────

export interface PlanWorkspaceLike {
  id: string;
  ownerTeamId?: string | null;
  role?: string | null;
  planReadOnly?: boolean | null;
}

export type WorkspaceScope =
  | { kind: 'personal'; plan: AccountPlan }
  | { kind: 'company'; plan: AccountPlan; role: CompanyRole };

/**
 * Personal workspaces use the personal plan; team workspaces the company's.
 * A team without a company (legacy) has no plan UI: null.
 */
export function workspaceScope(a: WorkspaceAccount | null | undefined, ws: PlanWorkspaceLike | undefined): WorkspaceScope | null {
  if (!a || !ws) return null;
  if (ws.ownerTeamId == null) return { kind: 'personal', plan: a.personal };
  return a.company ? { kind: 'company', plan: a.company, role: a.company.role } : null;
}

/** Entry for limit messages in a workspace: owner or individual get the button. */
export function scopeEntry(a: WorkspaceAccount, scope: WorkspaceScope, now = Date.now()): PlanEntry | null {
  if (scope.kind === 'personal') return personalEntry(a);
  const e = accountEntry(a, now);
  return e.kind === 'button' ? e : null;
}

/** Limits that apply now for this scope (restricted → fallback row); null if unknown. */
export function scopeLimits(scope: WorkspaceScope | null) {
  if (!scope) return null;
  const plan = scope.plan.plan as PlanTierName;
  const def = PLANS[plan];
  if (!def) return null;
  return PLANS[scope.plan.state === 'restricted' ? def.restrictedTo : plan];
}

// ─────────────────────────────────────────────────────────
// Errors from IPC ("VOLT_ERR:<code>|<message>\nVOLT_DETAILS:<json>")
// ─────────────────────────────────────────────────────────

export interface LimitDetails {
  limit: string;
  max: number;
  used?: number;
  plan?: string;
  upgradable?: boolean;
}

export interface ParsedVoltError {
  code: string | null;
  message: string;
  details: LimitDetails | null;
}

export function parseVoltError(err: unknown): ParsedVoltError {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  let details: LimitDetails | null = null;
  const dm = /\nVOLT_DETAILS:(.*)$/.exec(raw);
  if (dm) {
    try {
      details = JSON.parse(dm[1]!) as LimitDetails;
    } catch {
      details = null;
    }
  }
  const body = dm ? raw.slice(0, dm.index) : raw;
  const m = /VOLT_ERR:([A-Z_]+)(?:\|([\s\S]*))?/.exec(body);
  if (!m) return { code: null, message: body, details };
  return { code: m[1]!, message: (m[2] ?? '').trim(), details };
}

/** Text of a refused create/invite (A2 "Hit" column). */
export function limitErrorText(d: LimitDetails | null, fallback: string, scope: 'personal' | 'company' = 'personal'): string {
  if (!d) return fallback;
  switch (d.limit) {
    case 'seats':
      return `No free seats. All ${d.max} seats are in use, including pending invites.`;
    case 'workspaces':
      return scope === 'company'
        ? `Your company has reached its limit of ${d.max} workspaces.`
        : `You've reached your plan's limit of ${d.max} workspaces.`;
    case 'teams':
      return `Your company has reached its limit of ${d.max} teams.`;
    case 'sharedWorkspaces':
      return 'Your plan does not include shared workspaces.';
    default:
      return fallback;
  }
}

/** Action under a limit error box: entry button for owner/individual, else a note. */
export function limitAction(limit: string | undefined, a: WorkspaceAccount | null | undefined, scope: 'personal' | 'company'): PlanEntry | null {
  if (!a) return null;
  const seats = limit === 'seats';
  if (scope === 'personal' && !a.company) {
    const e = personalEntry(a);
    return seats && e.kind === 'button' ? { ...e, label: 'Add seats in browser' } : e;
  }
  const role = a.company?.role;
  if (role === 'OWNER') return { kind: 'button', label: seats ? 'Add seats in browser' : 'Manage billing in browser', to: '/account/billing/' };
  return { kind: 'note', text: seats ? 'Ask a company owner to add seats.' : 'Ask a company owner to upgrade.' };
}

/** Company-scoped error copy (A5) that does not depend on details. */
export const COMPANY_ERRORS: Record<string, string> = {
  COMPANY_ROLE: 'Only company owners and admins can create teams.',
  GUEST_NOT_ALLOWED: "This person is in another company and can't be added as a guest.",
};

export function guestNotAllowedText(name: string | undefined): string {
  return `${name || 'This person'} is in another company and can't be added as a guest.`;
}

/** A5 company errors whose copy needs the server's extra field. */
export function companyErrorText(e: ParsedVoltError): string | null {
  const d = e.details as { company?: string; name?: string } | null;
  if (e.code === 'ALREADY_IN_COMPANY') return alreadyInCompanyText(d?.company);
  if (e.code === 'GUEST_NOT_ALLOWED') return guestNotAllowedText(d?.name);
  return e.code ? (COMPANY_ERRORS[e.code] ?? null) : null;
}

export function alreadyInCompanyText(company: string | undefined): string {
  return `You're already in ${company || 'another company'}. A person can belong to one company. Leave it first, then accept this invite.`;
}

// ─────────────────────────────────────────────────────────
// Near-limit lines (A2), read at the moment of creating
// ─────────────────────────────────────────────────────────

export type NearKind = 'workspaces' | 'requests' | 'chains' | 'mocks';

export function nearLimitText(kind: NearKind, used: number, max: number | null | undefined): string | null {
  if (max == null || !Number.isFinite(max) || max <= 0 || used < max * PLAN_NEAR_LIMIT_RATIO) return null;
  switch (kind) {
    case 'workspaces':
      return `You're using ${used} of ${max} workspaces.`;
    case 'requests':
      return `${used} of ${max} requests in this workspace.`;
    case 'chains':
      return `${used} of ${max} chains in this workspace.`;
    case 'mocks':
      return `${used} of ${max} mocks in this collection.`;
  }
}

// ─────────────────────────────────────────────────────────
// Strips (A2 refusals, A3 read-only, A4 grace)
// ─────────────────────────────────────────────────────────

const KIND_NOUN: Record<SyncRowLimitKey, string> = {
  requestsPerWorkspace: 'requests',
  chainBoardsPerWorkspace: 'chains',
  mocksPerCollection: 'mocks',
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function refusalStripText(count: number, limits: Partial<Record<SyncRowLimitKey, number>>, canAct: boolean): string {
  const kinds = (Object.keys(limits) as SyncRowLimitKey[])
    .filter((k) => KIND_NOUN[k])
    .map((k) => `${limits[k]} ${KIND_NOUN[k]}`)
    .join(', ');
  const head = `${count} ${plural(count, 'item stays', 'items stay')} on this device only.${kinds ? ` Plan limits reached: ${kinds}.` : ''}`;
  return `${head}${canAct ? '' : ' Ask a company owner to raise the limit.'} They sync again once there is room.`;
}

export function syncTooltipPlanLine(count: number): string {
  return `${count} ${plural(count, 'item stays', 'items stay')} on this device (plan limit)`;
}

export function planPendingLabel(count: number): string {
  return `${count} local ${plural(count, 'change', 'changes')} can't sync (plan limit)`;
}

export const PLAN_READ_ONLY_TOOLTIP = 'Read-only because of your plan. Nothing was deleted.';
export { PLAN_READ_ONLY_HINT } from './readonly';

export function readOnlyStripText(scope: WorkspaceScope): string {
  if (scope.kind === 'company') {
    const base = "Your company's plan has ended, so its workspaces are read-only. Nothing was deleted.";
    return scope.role === 'OWNER' ? `${base} Renew to edit again.` : `${base} Ask a company owner to renew.`;
  }
  const def = PLANS[scope.plan.plan as PlanTierName];
  const max = def ? PLANS[def.restrictedTo].workspaces : PLANS.FREE.workspaces;
  return `This workspace is read-only because your plan allows ${max} workspaces and it is not among the oldest ${max}. Nothing was deleted.`;
}

/**
 * Lapse after a local trial: grace runs PLAN_GRACE_DAYS from trialEndsAt. A
 * lapse after paying starts from the period end instead, so it differs.
 */
export function trialEndedUnpaid(p: AccountPlan): boolean {
  if (!p.trialEndsAt || !p.graceUntil) return false;
  const gap = new Date(p.graceUntil).getTime() - new Date(p.trialEndsAt).getTime();
  return Math.abs(gap - 14 * DAY) < DAY;
}

export function graceStripText(scope: WorkspaceScope, locale?: string): string {
  const until = fmtDate(scope.plan.graceUntil, locale);
  const base = trialEndedUnpaid(scope.plan)
    ? `Your trial ended. Choose a plan by ${until} to keep editing. Nothing is deleted.`
    : `Payment failed. You can keep editing until ${until}, then workspaces become read-only. Nothing is deleted.`;
  if (scope.kind === 'company' && scope.role !== 'OWNER') return `${base} Ask a company owner to update the payment method.`;
  return base;
}

/** One toast per device per account when a trial first shows (A4). */
export function trialToastText(p: AccountPlan, locale?: string): string {
  return `Your 7-day trial has started. It ends ${fmtDate(p.trialEndsAt, locale)}.`;
}

/** Accounts in this object that are trialing, with a stable per-account key. */
export function trialAccounts(a: WorkspaceAccount, userKey: string): Array<{ key: string; plan: AccountPlan }> {
  const out: Array<{ key: string; plan: AccountPlan }> = [];
  if (a.personal.state === 'trial') out.push({ key: `personal:${userKey}`, plan: a.personal });
  if (a.company?.state === 'trial') out.push({ key: `company:${a.company.id}`, plan: a.company });
  return out;
}

type WorkspaceList = { personal?: PlanWorkspaceLike[]; team?: PlanWorkspaceLike[] } | undefined;

export function findWorkspace(list: WorkspaceList, id: string | null | undefined): PlanWorkspaceLike | undefined {
  if (!list || !id) return undefined;
  return list.personal?.find((w) => w.id === id) ?? list.team?.find((w) => w.id === id);
}

export type StripKind = 'readonly' | 'grace' | 'refused';

/** Strips that apply to this workspace, in display order (at most one of each). */
export function planStrips(plan: PlanStatus | null, list: WorkspaceList, workspaceId: string | null | undefined): StripKind[] {
  if (!plan?.account || !workspaceId) return [];
  const ws = findWorkspace(list, workspaceId);
  const out: StripKind[] = [];
  const scope = workspaceScope(plan.account, ws);
  if (ws?.planReadOnly && ws.role !== 'VIEWER') out.push('readonly');
  else if (scope?.plan.state === 'grace') out.push('grace');
  if (plan.refused.some((r) => r.workspaceId === workspaceId && r.count > 0)) out.push('refused');
  return out;
}

/** Cheap check so the plan module loads only when a strip will show. */
export function planStripsNeeded(plan: PlanStatus | null, list: WorkspaceList, workspaceId: string | null | undefined): boolean {
  return planStrips(plan, list, workspaceId).length > 0;
}
