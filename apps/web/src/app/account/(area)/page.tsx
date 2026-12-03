'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PLAN_TRIAL_DAYS } from '@volt/shared/plans';
import { useAccount } from '@/components/account/AccountShell';
import { ConfirmDialog } from '@/components/account/Dialog';
import { Badge, Card, LoadError, Loading, Meter, PageHeader } from '@/components/account/ui';
import { api, isApiError } from '@/lib/account/api';
import type { AccountSummary, CompanyRef, Usage } from '@/lib/account/types';
import { useLoad } from '@/lib/account/useLoad';
import {
  auditText,
  formatCount,
  formatDateTime,
  formatMax,
  isNearLimit,
  permissions,
  planBadge,
  planLine,
  planName,
  roleName,
  seatOverflow,
  summaryFromOverview,
} from '@/lib/account/view';

export default function OverviewPage() {
  const { account } = useAccount();
  return account.company ? <CompanyOverview company={account.company} /> : <PersonalOverview summary={account.personal} />;
}

function PlanCard({ summary, billingLink }: { summary: AccountSummary; billingLink: boolean }) {
  const badge = planBadge(summary);
  return (
    <Card as="div">
      <div className="text-[13px] text-text-muted">Plan</div>
      <div className="flex flex-wrap items-baseline gap-2.5">
        <span className="text-[26px] font-bold">{planName(summary.plan)}</span>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>
      <div className="text-text-muted">{planLine(summary)}</div>
      {billingLink && (
        <Link href="/account/billing/" className="link mt-auto self-start py-1.5">
          Manage billing
        </Link>
      )}
    </Card>
  );
}

function PersonalOverview({ summary }: { summary: AccountSummary }) {
  return (
    <>
      <PageHeader title="Overview" subtitle="Your plan and account." />
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))]">
        <PlanCard summary={summary} billingLink />
        <Card as="div">
          <div className="text-[13px] text-text-muted">Company</div>
          <div className="text-[19px] font-semibold">Work with your team</div>
          <p className="text-text-muted">
            A company shares team workspaces and pays per seat. Your {PLAN_TRIAL_DAYS}-day Business trial starts when you
            create it. No card needed.
          </p>
          <Link href="/account/new-company/" className="btn-account mt-auto self-start">
            Create a company
          </Link>
        </Card>
      </div>
    </>
  );
}

/** Member view of the base overview fields, shaped for the plan card. */
function UsageRow({ label, usage, nearText }: { label: string; usage: Usage; nearText: string }) {
  const near = isNearLimit(usage.used, usage.max);
  const text = `${formatCount(usage.used)} / ${formatMax(usage.max)}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between gap-3">
        <span>{label}</span>
        <span className={`font-mono text-[13px] ${near ? 'text-warning' : 'text-text-muted'}`}>{text}</span>
      </div>
      <Meter used={usage.used} max={usage.max} warn={near} label={`${text} ${label.toLowerCase()}`} />
      {near && <div className="text-[13px] text-warning">{nearText}</div>}
    </div>
  );
}

function CompanyOverview({ company }: { company: CompanyRef }) {
  const { reload, notify } = useAccount();
  const router = useRouter();
  const perms = permissions(company.role);
  const overview = useLoad(() => api.overview(company.id), company.id);
  // Owners and admins: 5 latest audit rows. Members: their own teams.
  const activity = useLoad(
    perms.auditLog
      ? () =>
          api.auditLog(company.id).then(
            (r) => ({ entries: r.entries.slice(0, 5), unavailable: false }),
            (e: unknown) => {
              if (isApiError(e, 'PLAN_FEATURE_UNAVAILABLE')) return { entries: [], unavailable: true };
              throw e;
            },
          )
      : null,
    company.id,
  );
  const myTeams = useLoad(perms.seeUsage ? null : () => api.teams(company.id), company.id);
  const [leaving, setLeaving] = useState(false);

  const o = overview.data;
  const seatsOver = o?.usage ? seatOverflow(o.usage.seats.used, o.usage.seats.max) : null;
  const subtitle = perms.seeUsage ? "Your company's plan, seats and usage." : `You're a ${roleName(company.role).toLowerCase()} of ${company.name}.`;

  return (
    <>
      <PageHeader
        title="Overview"
        subtitle={subtitle}
        actions={
          perms.invite && (
            <Link href="/account/members/" className="btn-account">
              Invite members
            </Link>
          )
        }
      />
      {overview.error ? (
        <LoadError message={overview.error} onRetry={() => void overview.reload()} />
      ) : !o ? (
        <Loading />
      ) : (
        <>
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr))]">
            <PlanCard summary={o.billing ?? summaryFromOverview(o, company)} billingLink={perms.readBilling} />
            {o.usage && (
              <Card as="div">
                <div className="text-[13px] text-text-muted">Seats</div>
                <div className="flex items-baseline gap-2">
                  <span className={`text-[26px] font-bold ${seatsOver ? 'text-warning' : ''}`}>{formatCount(o.usage.seats.used)}</span>
                  <span className="text-text-muted">of {formatMax(o.usage.seats.max)} used</span>
                </div>
                <Meter
                  thick
                  warn={!!seatsOver}
                  used={o.usage.seats.used}
                  max={o.usage.seats.max}
                  label={`${o.usage.seats.used} of ${formatMax(o.usage.seats.max)} seats used`}
                />
                <div className="text-text-muted">
                  {o.usage.seats.members} {o.usage.seats.members === 1 ? 'member' : 'members'}
                  {o.usage.seats.guests > 0 && `, ${o.usage.seats.guests} ${o.usage.seats.guests === 1 ? 'guest' : 'guests'}`} and{' '}
                  {o.usage.seats.pendingInvites} pending {o.usage.seats.pendingInvites === 1 ? 'invite' : 'invites'}.
                </div>
                {seatsOver && <div className="text-warning">{seatsOver}</div>}
                {perms.manageBilling ? (
                  <Link href="/account/billing/" className="link mt-auto self-start py-1.5">
                    {seatsOver ? 'Choose a plan' : 'Add or remove seats'}
                  </Link>
                ) : (
                  seatsOver && <div className="text-text-muted">Ask the company owner to choose a plan.</div>
                )}
              </Card>
            )}
          </div>

          {o.usage && (
            <Card>
              <div className="flex flex-wrap justify-between gap-2">
                <h2 className="text-lg font-semibold">Usage against plan limits</h2>
                <span className="text-[14px] text-text-muted">
                  {o.usage.scope === 'team' ? 'Limits apply per team on this plan.' : 'Limits apply to synced data.'}
                </span>
              </div>
              <div className="grid gap-x-10 gap-y-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))]">
                <UsageRow label="Teams" usage={o.usage.teams} nearText="Close to its limit." />
                <UsageRow label="Workspaces" usage={o.usage.workspaces} nearText="Close to its limit." />
                <UsageRow label="Requests, largest workspace" usage={o.usage.largestWorkspace.requests} nearText="Close to its limit." />
                <UsageRow label="Chains, largest workspace" usage={o.usage.largestWorkspace.chainBoards} nearText="Close to its limit." />
              </div>
            </Card>
          )}

          {perms.auditLog && (
            <Card className="gap-2">
              <div className="flex items-baseline justify-between gap-3 pb-2">
                <h2 className="text-lg font-semibold">Recent activity</h2>
                {!activity.data?.unavailable && (
                  <Link href="/account/settings/#audit" className="link text-[14px]">
                    Open audit log
                  </Link>
                )}
              </div>
              {activity.error ? (
                <LoadError message={activity.error} onRetry={() => void activity.reload()} />
              ) : !activity.data ? (
                <Loading />
              ) : activity.data.unavailable ? (
                <p className="text-text-muted">The audit log is part of Business.</p>
              ) : activity.data.entries.length === 0 ? (
                <p className="text-text-muted">No activity yet.</p>
              ) : (
                <ul>
                  {activity.data.entries.map((e) => (
                    <li key={e.id} className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border py-3">
                      <span className="flex-[1_1_320px]">
                        {e.actor ? `${e.actor.name}: ` : ''}
                        {auditText(e.action, e.metadata)}
                      </span>
                      <span className="text-[14px] text-text-muted">{formatDateTime(e.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {!perms.seeUsage && (
            <Card>
              <h2 className="text-lg font-semibold">Your teams</h2>
              {myTeams.error ? (
                <LoadError message={myTeams.error} onRetry={() => void myTeams.reload()} />
              ) : !myTeams.data ? (
                <Loading />
              ) : myTeams.data.teams.length === 0 ? (
                <p className="text-text-muted">You&apos;re not in a team yet. Ask a company admin to add you.</p>
              ) : (
                <ul>
                  {myTeams.data.teams.map((t) => (
                    <li key={t.id} className="flex flex-wrap justify-between gap-x-4 border-t border-border py-3">
                      <span className="font-medium">{t.name}</span>
                      <span className="text-[14px] text-text-muted">
                        {roleName(t.myRole)} · {t.workspaceCount} {t.workspaceCount === 1 ? 'workspace' : 'workspaces'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {perms.leave && company.role === 'MEMBER' && (
            <div>
              <button type="button" className="link text-text-muted" onClick={() => setLeaving(true)}>
                Leave company
              </button>
            </div>
          )}
        </>
      )}

      {leaving && (
        <ConfirmDialog
          title={`Leave ${company.name}?`}
          body="You lose access to its teams. Your personal workspaces are not affected."
          confirmLabel="Leave company"
          destructive
          errorContext="leave"
          onClose={() => setLeaving(false)}
          onConfirm={async () => {
            await api.leaveCompany(company.id);
            notify(`You left ${company.name}.`);
            await reload();
            router.replace('/account/');
          }}
        />
      )}
    </>
  );
}
