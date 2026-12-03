// Response shapes of the account-area endpoints (apps/backend/src/company,
// apps/backend/src/billing/account-billing.*, apps/backend/src/auth). Dates
// arrive as ISO strings.
import type { PlanState, PlanTierName } from '@volt/shared/plans';

export type { PlanState, PlanTierName };
export type OrgRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type TeamRole = 'OWNER' | 'EDITOR' | 'VIEWER';
export type Interval = 'MONTH' | 'YEAR';

export interface User {
  id: string;
  email: string;
  name: string;
}

/** `summarize()` in apps/backend/src/billing/account.ts. */
export interface AccountSummary {
  plan: PlanTierName;
  state: PlanState;
  graceUntil: string | null;
  trialEndsAt: string | null;
  endsAt: string | null;
  interval: Interval | null;
  seats: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  trialUsed: boolean;
  hasCustomer: boolean;
  /** Restricted: over-cap workspaces are read-only (an account that once paid).
   *  false = growth only. Missing on older servers. */
  readOnlyOverflow?: boolean;
  /** The account has paid at least once. Missing on older servers. */
  everPaid?: boolean;
}

export interface CompanyRef {
  id: string;
  name: string;
  role: OrgRole;
  plan: PlanTierName;
  state: PlanState;
  graceUntil: string | null;
  trialEndsAt: string | null;
  /** Optional until the server sends them (see AccountSummary). */
  readOnlyOverflow?: boolean;
  everPaid?: boolean;
  hasCustomer?: boolean;
}

/** GET /me/account */
export interface MeAccount {
  user: User;
  personal: AccountSummary;
  company: CompanyRef | null;
}

export interface Usage {
  used: number;
  max: number | null;
}

/** GET /orgs/:id (members get the base fields only). */
export interface OrgOverview {
  id: string;
  name: string;
  role: OrgRole;
  ownerId: string;
  createdAt: string;
  plan: PlanTierName;
  state: PlanState;
  graceUntil: string | null;
  trialEndsAt: string | null;
  endsAt: string | null;
  /** Sent to every member (no `hasCustomer` here; that comes from /me/account). */
  readOnlyOverflow?: boolean;
  everPaid?: boolean;
  billing?: AccountSummary;
  usage?: {
    scope: 'account' | 'team';
    seats: Usage & { members: number; guests: number; pendingInvites: number };
    teams: Usage;
    workspaces: Usage;
    largestWorkspace: { requests: Usage; chainBoards: Usage };
  };
}

export interface MemberRow {
  userId: string;
  name: string;
  email: string;
  /** null for a guest (no membership in this company). */
  role: OrgRole | null;
  joinedAt: string;
  guest: boolean;
  teams: { id: string; name: string; role: TeamRole }[];
}

export interface InviteRow {
  id: string;
  email: string;
  orgRole: OrgRole;
  team: { id: string; name: string } | null;
  teamRole: TeamRole | null;
  expiresAt: string;
  createdAt: string;
  link: string;
}

export interface TeamRow {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  myRole: TeamRole | null;
  memberCount: number;
  workspaceCount: number;
}

export interface TeamDetail {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  members: { role: TeamRole; joinedAt: string; user: User }[];
  workspaces: { id: string; name: string }[];
}

export interface AuditEntry {
  id: string;
  teamId: string | null;
  action: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  actor: User | null;
}

/** GET /billing/:kind/:id */
export interface BillingStatus extends AccountSummary {
  account: { kind: 'user' | 'org'; id: string };
  seatsInUse: Usage | null;
  configured: boolean;
  canManage: boolean;
  canStartTrial: boolean;
  intervals: Record<Interval, boolean>;
}

export interface SeatChange {
  from: number;
  to: number;
  seatsAdded: 'now' | null;
  seatsReleased: 'now' | null;
  billedFrom: 'now' | string | null;
  refund: false;
}

/** 402 PLAN_LIMIT_EXCEEDED `details`. */
export interface PlanLimitDetails {
  limit: string;
  max: number | null;
  used: number;
  plan: PlanTierName;
  upgradable: boolean;
}
