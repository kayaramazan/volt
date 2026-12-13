// Pure view logic of the account area: who sees which page and button, copy
// for errors, banners and confirmations. The server enforces every role;
// this only hides what would answer 403 (F8-ui B1).
import { PLAN_NEAR_LIMIT_RATIO, type PlanState, type PlanTierName } from '@volt/shared/plans';
import { ApiError } from './api';
import type { AccountSummary, CompanyRef, MeAccount, OrgOverview, OrgRole, PlanLimitDetails, TeamRole } from './types';

export type AccountPage = 'overview' | 'members' | 'teams' | 'billing' | 'settings';

export interface NavItem {
  page: AccountPage;
  href: string;
  label: string;
}

const NAV: Record<AccountPage, NavItem> = {
  overview: { page: 'overview', href: '/account/', label: 'Overview' },
  members: { page: 'members', href: '/account/members/', label: 'Members' },
  teams: { page: 'teams', href: '/account/teams/', label: 'Teams' },
  billing: { page: 'billing', href: '/account/billing/', label: 'Billing' },
  settings: { page: 'settings', href: '/account/settings/', label: 'Settings' },
};

/** Pages each kind of account can open (F8-ui B1). `null` = no company. */
export function pagesFor(role: OrgRole | null): AccountPage[] {
  switch (role) {
    case 'OWNER':
    case 'ADMIN':
      return ['overview', 'members', 'teams', 'billing', 'settings'];
    case 'MEMBER':
      return ['overview', 'teams'];
    default:
      return ['overview', 'billing'];
  }
}

export function navFor(role: OrgRole | null): NavItem[] {
  return pagesFor(role).map((p) => NAV[p]);
}

export function canOpen(page: AccountPage, role: OrgRole | null): boolean {
  return pagesFor(role).includes(page);
}

export const pageFromPath = (path: string): AccountPage | null => {
  const seg = path.replace(/^\/account\/?/, '').split('/')[0] ?? '';
  if (seg === '') return 'overview';
  return (['members', 'teams', 'billing', 'settings'] as const).find((p) => p === seg) ?? null;
};

/** What a company role may do. Team-level rights come from `canDeleteTeam`. */
export function permissions(role: OrgRole | null) {
  const owner = role === 'OWNER';
  const manager = owner || role === 'ADMIN';
  return {
    /** Usage, seats and activity on Overview. */
    seeUsage: manager,
    invite: manager,
    changeRoles: manager,
    removeMembers: manager,
    createTeam: manager,
    renameTeam: manager,
    manageTeamMembers: manager,
    manageBilling: owner,
    readBilling: manager,
    renameCompany: owner,
    transferOwnership: owner,
    deleteCompany: owner,
    auditLog: manager,
    /** The owner transfers first (server: CANNOT_REMOVE_COMPANY_OWNER). */
    leave: role === 'ADMIN' || role === 'MEMBER',
  };
}

/** Company OWNER, or an OWNER of that team (lead ruling, F8.md "As built"). */
export function canDeleteTeam(role: OrgRole | null, myTeamRole: TeamRole | null): boolean {
  return role === 'OWNER' || myTeamRole === 'OWNER';
}

/** A row the actor may remove: never the company owner, never themselves (they leave instead). */
export function canRemoveMember(role: OrgRole | null, row: { role: OrgRole | null; userId: string }, me: string) {
  return permissions(role).removeMembers && row.role !== 'OWNER' && row.userId !== me;
}

// ─── Plan display ─────────────────────────────────────────

const PLAN_NAMES: Record<PlanTierName, string> = {
  FREE: 'Free',
  PRO: 'Pro',
  BUSINESS: 'Business',
  TEAM_LEGACY_FREE: 'Team (legacy Free)',
  TEAM_LEGACY_PRO: 'Team (legacy Pro)',
};

export function planName(plan: PlanTierName | string): string {
  return PLAN_NAMES[plan as PlanTierName] ?? plan;
}

export function roleName(role: OrgRole | TeamRole | null, guest = false): string {
  if (guest || !role) return 'Guest';
  return role.charAt(0) + role.slice(1).toLowerCase();
}

const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const DATE_TIME = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : DATE.format(d);
}

/** "Billing period" row value; null hides the row (no subscription interval, e.g. a plan that ended). */
export function billingPeriodLabel(interval: string | null | undefined): string | null {
  return interval === 'YEAR' ? 'Yearly' : interval === 'MONTH' ? 'Monthly' : null;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : DATE_TIME.format(d);
}

export type BadgeTone = 'success' | 'accent' | 'warning' | 'error' | 'muted';

type StateFields = Pick<CompanyRef, 'state' | 'graceUntil' | 'trialEndsAt'> &
  Partial<Pick<CompanyRef, 'readOnlyOverflow' | 'everPaid' | 'hasCustomer'>>;

const DAY_MS = 86_400_000;

/**
 * Restricted with nothing read-only: an account that never paid only loses
 * growth (F8-ui M1). Older servers omit `readOnlyOverflow`; then the old
 * read-only copy stays.
 */
export function growthOnly(s: Partial<StateFields>): boolean {
  return s.state === 'restricted' && s.readOnlyOverflow === false;
}

/**
 * Grace after a trial that ended unpaid, not a failed payment (F8-ui M2).
 * A failed payment needs a billing customer; without `hasCustomer` (older
 * servers) a grace that starts at the end of the trial (graceUntil -
 * trialEndsAt = 14 d) counts as a trial end, the same rule as the desktop.
 */
export function trialEnded(s: Partial<StateFields>): boolean {
  if (s.state !== 'grace') return false;
  if (s.hasCustomer === true) return false;
  if (s.hasCustomer === false) return true;
  return (
    !!s.trialEndsAt &&
    !!s.graceUntil &&
    new Date(s.graceUntil).getTime() - new Date(s.trialEndsAt).getTime() === 14 * DAY_MS
  );
}

/**
 * Plan summary for callers without billing access (members get no
 * `billing` on GET /orgs/:id). Keeps the lapse fields, so the badge and plan
 * line follow the same rules as the banner for every role (F8-ui M1).
 * `hasCustomer` comes from the /me/account company ref.
 */
export function summaryFromOverview(
  o: Pick<OrgOverview, 'plan' | 'state' | 'graceUntil' | 'trialEndsAt' | 'endsAt' | 'readOnlyOverflow' | 'everPaid'>,
  company: Pick<CompanyRef, 'readOnlyOverflow' | 'everPaid' | 'hasCustomer'> | null,
): AccountSummary {
  return {
    plan: o.plan,
    state: o.state,
    graceUntil: o.graceUntil,
    trialEndsAt: o.trialEndsAt,
    endsAt: o.endsAt,
    interval: null,
    seats: 1,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    trialUsed: false,
    // Unknown stays unknown: trialEnded() then falls back to the date rule.
    hasCustomer: company?.hasCustomer as boolean,
    readOnlyOverflow: o.readOnlyOverflow ?? company?.readOnlyOverflow,
    everPaid: o.everPaid ?? company?.everPaid,
  };
}

/** Plan badge: always text, never colour alone (F8-ui B2). */
export function planBadge(s: Pick<AccountSummary, 'state' | 'plan'> & Partial<AccountSummary>): {
  label: string;
  tone: BadgeTone;
} {
  if (s.state === 'trial') return { label: 'Trial', tone: 'accent' };
  if (s.state === 'grace') return trialEnded(s) ? { label: 'Trial ended', tone: 'warning' } : { label: 'Past due', tone: 'warning' };
  if (s.state === 'restricted') {
    return growthOnly(s) ? { label: 'Plan ended', tone: 'warning' } : { label: 'Read-only', tone: 'error' };
  }
  if (s.cancelAtPeriodEnd && s.endsAt) return { label: `Cancels on ${formatDate(s.endsAt)}`, tone: 'warning' };
  if (s.plan === 'FREE') return { label: 'Free', tone: 'muted' };
  return { label: 'Active', tone: 'success' };
}

/** One line under the plan name: interval and the next date that matters. */
export function planLine(s: AccountSummary): string {
  if (s.state === 'trial' && s.trialEndsAt) return `Trial ends on ${formatDate(s.trialEndsAt)}.`;
  if (s.state === 'grace' && s.graceUntil) return `Editing stays on until ${formatDate(s.graceUntil)}.`;
  if (s.state === 'restricted') {
    return growthOnly(s)
      ? "Can't grow past the Free limits. Existing workspaces stay editable."
      : 'Workspaces are read-only. Nothing is deleted.';
  }
  if (s.cancelAtPeriodEnd && s.endsAt) return `Cancels on ${formatDate(s.endsAt)}.`;
  if (s.plan === 'FREE') return 'No subscription.';
  const billed = s.interval === 'YEAR' ? 'Billed yearly.' : s.interval === 'MONTH' ? 'Billed monthly.' : '';
  const renews = s.currentPeriodEnd ? ` Renews on ${formatDate(s.currentPeriodEnd)}.` : '';
  return `${billed}${renews}`.trim();
}

export function isNearLimit(used: number, max: number | null): boolean {
  return max !== null && max > 0 && used / max >= PLAN_NEAR_LIMIT_RATIO;
}

/** Share of a meter, 0..100. Unlimited reads as 0. */
export function meterPercent(used: number, max: number | null): number {
  if (max === null || max <= 0) return 0;
  return Math.min(100, Math.round((used / max) * 100));
}

export const formatCount = (n: number) => n.toLocaleString('en-US');
export const formatMax = (n: number | null) => (n === null ? 'Unlimited' : formatCount(n));

// ─── Banners (grace and restricted) ───────────────────────

export interface Banner {
  text: string;
  /** Owners get an action; others are told whom to ask. */
  action: 'update-payment' | 'renew' | 'choose-plan' | null;
  note: string | null;
}

/** Account-wide warning for every account page (F8-ui B2, M1, M2). */
export function accountBanner(s: StateFields, role: OrgRole | null): Banner | null {
  const owner = role === null || role === 'OWNER';
  const company = role !== null;
  if (s.state === 'grace') {
    const by = formatDate(s.graceUntil);
    const ended = trialEnded(s);
    const after =
      s.everPaid === false
        ? "After that you can't grow past the Free limits. Nothing is deleted."
        : 'After that your workspaces become read-only. Nothing is deleted.';
    const text = ended
      ? `Your trial has ended. Choose a plan by ${by} to keep your plan's limits. ${after}`
      : `Payment failed. Update your payment method by ${by} to keep editing. ${after}`;
    return {
      text,
      action: owner ? (ended ? 'choose-plan' : 'update-payment') : null,
      note: owner ? null : ended ? 'Ask the company owner to choose a plan.' : 'Ask the company owner to update the payment method.',
    };
  }
  if (s.state === 'restricted') {
    if (growthOnly(s)) {
      return {
        text: company
          ? "Your company's plan has ended. Existing workspaces stay editable; adding members, teams or workspaces is blocked until you choose a plan. Nothing is deleted."
          : "Your plan has ended. Existing workspaces stay editable; you can't grow past the Free limits until you choose a plan. Nothing is deleted.",
        action: owner ? 'choose-plan' : null,
        note: owner ? null : 'Ask the company owner to choose a plan.',
      };
    }
    return {
      text: company
        ? 'Your company is read-only. Renew to edit again. Nothing is deleted.'
        : 'Your account is read-only over the Free limits. Renew to edit again. Nothing is deleted.',
      action: owner ? 'renew' : null,
      note: owner ? null : 'Ask the company owner to renew the plan.',
    };
  }
  return null;
}

export function bannerFor(acct: MeAccount): Banner | null {
  if (acct.company) return accountBanner(acct.company, acct.company.role);
  return accountBanner(acct.personal, null);
}

// ─── Seats ────────────────────────────────────────────────

export const SEAT_DECREASE_TERMS = 'Seats are released now; your bill drops at renewal; no refund.';

/** Confirmation dialog copy for a seat change from `from` to `to`. */
export function seatChangeConfirm(from: number, to: number, renewal: string | null) {
  const n = Math.abs(to - from);
  const seats = n === 1 ? 'seat' : 'seats';
  if (to > from) {
    return {
      title: `Add ${n} ${seats}?`,
      body: `You'll be charged now for the rest of the current period, prorated. From your next renewal you pay for ${to} seats.`,
      confirm: n === 1 ? 'Add seat' : 'Add seats',
    };
  }
  const when = renewal ? ` Your next renewal is on ${formatDate(renewal)}.` : '';
  return {
    title: `Remove ${n} ${seats}?`,
    body: `${SEAT_DECREASE_TERMS}${when}`,
    confirm: n === 1 ? 'Remove seat' : 'Remove seats',
  };
}

/** Toast after POST .../seats, from the response's `seatChange`. */
export function seatChangeResult(c: { from: number; to: number; seatsReleased: 'now' | null; billedFrom: string | null }) {
  if (c.to === c.from) return 'Seats unchanged.';
  if (c.seatsReleased === 'now') {
    const when = c.billedFrom && c.billedFrom !== 'now' ? ` on ${formatDate(c.billedFrom)}` : '';
    return `You now have ${c.to} seats. Your bill drops at renewal${when}; no refund.`;
  }
  return `You now have ${c.to} seats. The added seats were charged, prorated.`;
}

/**
 * More people than the plan's seats (a trial or plan that ended with the
 * trial's seats in use). Nobody is removed; growth is blocked. Null when the
 * count fits.
 */
export function seatOverflow(used: number, max: number | null): string | null {
  if (max === null || used <= max) return null;
  const people = used === 1 ? 'person' : 'people';
  const seats = max === 1 ? 'seat' : 'seats';
  return `${formatCount(used)} ${people}, but your plan includes ${formatCount(max)} ${seats}. Nobody is removed; you can't add anyone until you choose a plan or buy seats.`;
}

export function seatHelper(used: number): string {
  return `${used} in use. Remove members or revoke invites to go lower.`;
}

// ─── Errors ───────────────────────────────────────────────

/** The caller's role or membership does not allow this page (403 COMPANY_ROLE, 404 NOT_COMPANY_MEMBER). */
export function isForbidden(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'COMPANY_ROLE' || e.code === 'NOT_COMPANY_MEMBER');
}

export type ErrorContext =
  | 'signin'
  | 'signup'
  | 'invite'
  | 'transfer'
  | 'leave'
  | 'deleteCompany'
  | 'createCompany'
  | 'team'
  | 'seats'
  | 'billing'
  | 'other';

/** User-facing copy for an API error. */
export function errorMessage(e: unknown, ctx: ErrorContext = 'other'): string {
  if (!(e instanceof ApiError)) return 'Something went wrong. Try again.';
  const x = e.extra;
  switch (e.code) {
    case 'NETWORK':
      return 'You appear to be offline.';
    case 'INVALID_CREDENTIALS':
      return 'Incorrect email or password.';
    case 'ACCOUNT_LOCKED':
      return 'Too many attempts. Try again in a few minutes.';
    case 'RATE_LIMITED':
      if (ctx === 'signin') return 'Too many attempts. Try again in a few minutes.';
      if (ctx === 'seats') return 'A seat change is already in progress. Try again in a moment.';
      return 'Too many requests. Try again in a minute.';
    case 'ORIGIN_NOT_ALLOWED':
      return 'Sign-in from this address is not allowed.';
    case 'EMAIL_TAKEN':
      return 'An account with this email already exists. Sign in instead.';
    case 'EMAIL_NOT_VERIFIED':
      return 'Verify your email address first. Check your inbox for the link.';
    case 'INVITE_EXISTS':
      return 'This address already has an invite.';
    case 'ALREADY_IN_COMPANY':
      if (ctx === 'invite') return 'This person is already in your company.';
      return typeof x.company === 'string'
        ? `You're already in ${x.company}. A person can belong to one company.`
        : "You're already in a company. A person can belong to one company.";
    case 'GUEST_NOT_ALLOWED': {
      const name = typeof x.name === 'string' ? x.name : 'This person';
      return `${name} isn't a member of this company, so they can't join its teams. Invite them to the company first.`;
    }
    case 'CANNOT_REMOVE_COMPANY_OWNER':
      if (ctx === 'leave') return 'The owner cannot leave. Transfer ownership first.';
      if (ctx === 'transfer') return 'You already own this company. Pick an admin.';
      return 'The company owner cannot be removed or changed. Transfer ownership first.';
    case 'CANNOT_REMOVE_LAST_OWNER':
      return 'A team needs at least one owner.';
    case 'COMPANY_ROLE':
      if (e.status === 409 && ctx === 'transfer') return 'Ownership can only go to a company admin.';
      if (ctx === 'team') return 'Only the company owner or a team owner can delete this team.';
      if (ctx === 'billing' || ctx === 'seats') return 'Only the company owner can change billing.';
      return "You don't have permission to do this.";
    case 'NOT_COMPANY_MEMBER':
      return 'This person is no longer in the company.';
    case 'NOT_TEAM_MEMBER':
      return 'This team no longer exists or the person is not in it.';
    case 'INVITE_NOT_FOUND':
      return 'This invite no longer exists.';
    case 'INVITE_ALREADY_ACCEPTED':
      return 'This invite has already been accepted.';
    case 'SUBSCRIPTION_ACTIVE':
      if (ctx === 'deleteCompany') return 'Cancel the subscription first.';
      return 'This account already has a subscription. Manage it in the billing portal.';
    case 'SEATS_BELOW_USED':
      return typeof x.used === 'number'
        ? `Seats can't be lower than the ${x.used} in use.`
        : "Seats can't be lower than the number in use.";
    case 'SEATS_CHANGE_REFUSED':
      if (x.reason === 'payment') return 'The payment for the added seats failed. Update your payment method in the billing portal.';
      if (x.reason === 'inactive') return "Seats can't be changed while the subscription is cancelled or not active.";
      return 'A change to this subscription is still in progress. Try again in a minute.';
    case 'TRIAL_ALREADY_USED':
      return 'The trial has already been used on this account.';
    case 'NO_STRIPE_CUSTOMER':
    case 'NO_STRIPE_SUBSCRIPTION':
      return 'There is no subscription yet. Choose a plan first.';
    case 'BILLING_UNAVAILABLE':
    case 'STRIPE_NOT_CONFIGURED':
    case 'STRIPE_PRICE_NOT_CONFIGURED':
      return 'Billing is unavailable right now. Try again later.';
    case 'PLAN_READ_ONLY':
      return 'Your company is read-only. Renew to edit again. Nothing is deleted.';
    case 'PLAN_FEATURE_UNAVAILABLE':
      return 'The audit log is part of Business.';
    case 'PLAN_LIMIT_EXCEEDED':
      return planLimitText(e.details as PlanLimitDetails | undefined);
    case 'VALIDATION_ERROR':
      return 'Check the fields and try again.';
    default:
      if (e.status >= 500) return 'Something went wrong on our side. Try again.';
      return e.message || 'Something went wrong. Try again.';
  }
}

const LIMIT_NOUN: Record<string, string> = {
  seats: 'seats',
  teams: 'teams',
  workspaces: 'workspaces',
  requestsPerWorkspace: 'requests per workspace',
  chainBoardsPerWorkspace: 'chains per workspace',
  mocksPerCollection: 'mocks per collection',
};

/** 402 box text from `details` (F8-03). */
export function planLimitText(d: PlanLimitDetails | undefined): string {
  if (!d) return 'Your plan limit has been reached.';
  const noun = LIMIT_NOUN[d.limit] ?? d.limit;
  const max = d.max === null ? 'unlimited' : formatCount(d.max);
  return `Your ${planName(d.plan)} plan allows ${max} ${noun}, and ${formatCount(d.used)} are in use.`;
}

/** The follow-up line of a seat 402: owners go to Billing, others ask the owner. */
export function seatLimitAdvice(role: OrgRole | null): { text: string; billingLink: boolean } {
  return role === 'OWNER'
    ? { text: 'Add seats in Billing.', billingLink: true }
    : { text: 'Ask the company owner to add seats.', billingLink: false };
}

// ─── Audit log ────────────────────────────────────────────

export type AuditType = 'Members' | 'Roles' | 'Teams' | 'Billing' | 'Company';

const AUDIT_TYPE: Record<string, AuditType> = {
  COMPANY_MEMBER_INVITED: 'Members',
  COMPANY_MEMBER_JOINED: 'Members',
  COMPANY_MEMBER_REMOVED: 'Members',
  MEMBER_INVITED: 'Members',
  MEMBER_JOINED: 'Members',
  MEMBER_REMOVED: 'Members',
  ADMIN_JOINED_TEAM: 'Members',
  COMPANY_ROLE_CHANGED: 'Roles',
  MEMBER_ROLE_CHANGED: 'Roles',
  COMPANY_OWNERSHIP_TRANSFERRED: 'Roles',
  OWNERSHIP_TRANSFERRED: 'Roles',
  TEAM_CREATED: 'Teams',
  TEAM_DELETED: 'Teams',
  TEAM_RENAMED: 'Teams',
  SEATS_CHANGED: 'Billing',
  PLAN_STATE_CHANGED: 'Billing',
  TRIAL_STARTED: 'Billing',
  BILLING_CHECKOUT_STARTED: 'Billing',
  BILLING_PORTAL_OPENED: 'Billing',
  BILLING_PLAN_CHANGED: 'Billing',
  BILLING_CANCELED: 'Billing',
  COMPANY_CREATED: 'Company',
  COMPANY_DELETED: 'Company',
  COMPANY_RENAMED: 'Company',
};

export const AUDIT_TYPES: AuditType[] = ['Members', 'Roles', 'Teams', 'Billing', 'Company'];

export function auditType(action: string): AuditType {
  return AUDIT_TYPE[action] ?? 'Company';
}

/** One readable sentence per audit row. Ids in metadata are not resolved (no extra fetch). */
export function auditText(action: string, md: Record<string, unknown> | null): string {
  const m = md ?? {};
  const s = (k: string) => (typeof m[k] === 'string' || typeof m[k] === 'number' ? String(m[k]) : '');
  switch (action) {
    case 'COMPANY_CREATED':
      return `Created the company ${s('name')}`.trim();
    case 'COMPANY_RENAMED':
      return `Renamed the company to ${s('name')}`;
    case 'COMPANY_DELETED':
      return 'Deleted the company';
    case 'COMPANY_MEMBER_INVITED':
      return `Invited ${s('email')} as ${roleName((s('orgRole') || 'MEMBER') as OrgRole)}`;
    case 'COMPANY_MEMBER_JOINED':
      return `Joined the company as ${roleName((s('orgRole') || 'MEMBER') as OrgRole)}`;
    case 'COMPANY_MEMBER_REMOVED':
      if (m.revokedInvite) return `Revoked the invite for ${s('revokedInvite')}`;
      if (m.selfRemoval) return 'Left the company';
      return m.guest ? 'Removed a guest from the company' : 'Removed a member from the company';
    case 'COMPANY_ROLE_CHANGED':
      return `Changed a member from ${roleName(s('fromRole') as OrgRole)} to ${roleName(s('toRole') as OrgRole)}`;
    case 'COMPANY_OWNERSHIP_TRANSFERRED':
      return 'Transferred company ownership';
    case 'TEAM_CREATED':
      return `Created the team ${s('name')}`;
    case 'TEAM_RENAMED':
      return `Renamed a team to ${s('name')}`;
    case 'TEAM_DELETED':
      return `Deleted the team ${s('name')}`.trim();
    case 'MEMBER_JOINED':
      return 'Added a member to a team';
    case 'ADMIN_JOINED_TEAM':
      return 'Joined a team as an admin';
    case 'MEMBER_REMOVED':
      return 'Removed a member from a team';
    case 'MEMBER_ROLE_CHANGED':
      return 'Changed a team role';
    case 'MEMBER_INVITED':
      return `Invited ${s('email') || 'someone'} to a team`;
    case 'OWNERSHIP_TRANSFERRED':
      return 'Transferred team ownership';
    case 'SEATS_CHANGED':
      return m.from !== undefined ? `Changed seats from ${s('from')} to ${s('to')}` : 'Changed seats';
    case 'TRIAL_STARTED':
      return `Started the ${planName(s('plan') || 'BUSINESS')} trial`;
    case 'PLAN_STATE_CHANGED':
      return 'Plan or billing state changed';
    case 'BILLING_CHECKOUT_STARTED':
      return 'Started checkout';
    case 'BILLING_PORTAL_OPENED':
      return 'Opened the billing portal';
    case 'BILLING_PLAN_CHANGED':
      return 'Changed the plan';
    case 'BILLING_CANCELED':
      return 'Canceled the subscription';
    default:
      return action.toLowerCase().replace(/_/g, ' ');
  }
}

/** Plan state words used where a badge is not shown. */
export function stateWord(state: PlanState): string {
  return { active: 'Active', trial: 'Trial', grace: 'Past due', restricted: 'Read-only' }[state];
}
