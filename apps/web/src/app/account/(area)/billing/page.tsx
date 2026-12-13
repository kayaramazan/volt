'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { PLAN_TRIAL_DAYS, PLANS } from '@volt/shared/plans';
import { useAccount } from '@/components/account/AccountShell';
import { ConfirmDialog } from '@/components/account/Dialog';
import { Badge, Denied, ErrorText, InfoBox, LoadError, Loading, Meter, PageHeader } from '@/components/account/ui';
import { pricing } from '@/content/site';
import { api, isApiError } from '@/lib/account/api';
import type { BillingStatus, Interval } from '@/lib/account/types';
import { useLoad } from '@/lib/account/useLoad';
import {
  errorMessage,
  formatCount,
  billingPeriodLabel,
  formatDate,
  formatMax,
  permissions,
  planBadge,
  planName,
  seatChangeConfirm,
  seatChangeResult,
  seatHelper,
  seatOverflow,
  trialEnded,
} from '@/lib/account/view';
import { checkoutState, priceFor, showCheckout, type CheckoutReturn } from '@/lib/account/billing';

const PORTAL_MARK = 'volt.billing.portal';

type Intent = { checkout: 'success'; sessionId: string | null } | { checkout: 'cancel' } | { checkout: null; fromPortal: boolean };

function readIntent(): Intent {
  const p = new URLSearchParams(window.location.search);
  const checkout = p.get('checkout');
  if (checkout) window.history.replaceState(null, '', window.location.pathname);
  if (checkout === 'success') return { checkout: 'success', sessionId: p.get('session_id') };
  if (checkout === 'cancel') return { checkout: 'cancel' };
  let fromPortal = false;
  try {
    fromPortal = sessionStorage.getItem(PORTAL_MARK) === '1';
    sessionStorage.removeItem(PORTAL_MARK);
  } catch {
    /* storage blocked: plain load */
  }
  return { checkout: null, fromPortal };
}

export default function BillingPage() {
  const { account } = useAccount();
  const company = account.company;
  if (company && !permissions(company.role).readBilling) return <Denied />;
  const ref = company ? ({ kind: 'org', id: company.id } as const) : ({ kind: 'user', id: 'me' } as const);
  return <Billing kind={ref.kind} id={ref.id} isCompany={!!company} />;
}

function Billing({ kind, id, isCompany }: { kind: 'user' | 'org'; id: string; isCompany: boolean }) {
  const { reload: reloadAccount, notify } = useAccount();
  const [intent, setIntent] = useState<Intent | null>(null);
  const [ret, setRet] = useState<CheckoutReturn | null>(null);

  useEffect(() => {
    const i = readIntent();
    setIntent(i);
    if (i.checkout === 'success') setRet('confirming');
    if (i.checkout === 'cancel') setRet('canceled');
  }, []);

  // One read when the page opens. Back from Polar (checkout or portal): one refresh instead, so a late webhook never shows stale state.
  const status = useLoad<BillingStatus>(
    intent
      ? () => {
          if (intent.checkout === 'success') return api.refresh(kind, id, intent.sessionId ?? undefined);
          if (intent.checkout === null && intent.fromPortal) return api.refresh(kind, id).catch(() => api.billing(kind, id));
          return api.billing(kind, id);
        }
      : null,
    `${kind}:${id}:${intent ? 'go' : 'wait'}`,
  );

  // Polar makes the subscription a few seconds after sending the buyer back:
  // while it is not there, ask again a few times before showing "processing".
  // Three retries keep the page within the server's 5 refreshes a minute.
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (ret !== 'confirming') return;
    if (status.error) {
      setRet('processing');
      return;
    }
    if (!status.data) return;
    if (checkoutState(status.data) === 'paid') {
      setRet('paid');
      void reloadAccount();
      return;
    }
    if (retries >= 3) {
      setRet('processing');
      return;
    }
    const t = setTimeout(() => {
      api.refresh(kind, id).then(
        (next) => {
          setRetries((n) => n + 1);
          status.setData(() => next);
        },
        () => setRet('processing'),
      );
    }, 3000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- status.setData is stable
  }, [ret, status.data, status.error, retries, kind, id, reloadAccount]);

  const s = status.data;
  const [checkAgainError, setCheckAgainError] = useState<string | null>(null);

  async function checkAgain() {
    setCheckAgainError(null);
    try {
      const next = await api.refresh(kind, id, intent?.checkout === 'success' ? (intent.sessionId ?? undefined) : undefined);
      status.setData(() => next);
      const st = checkoutState(next);
      setRet(st);
      if (st === 'paid') void reloadAccount();
    } catch (e) {
      setCheckAgainError(errorMessage(e, 'billing'));
    }
  }

  async function openPortal() {
    const { url } = await api.portal(kind, id);
    try {
      sessionStorage.setItem(PORTAL_MARK, '1');
    } catch {
      /* storage blocked: the page just reads the status on return */
    }
    window.location.assign(url);
  }

  return (
    <>
      <PageHeader title="Billing" subtitle={isCompany ? 'Plan, seats, payment method and invoices.' : 'Your plan, payment method and invoices.'} />

      {ret === 'confirming' && <InfoBox>Confirming your payment…</InfoBox>}
      {ret === 'paid' && s && (
        <div role="status">
          <InfoBox tone="success">Payment received. You&apos;re on {planName(s.plan)}.</InfoBox>
        </div>
      )}
      {ret === 'processing' && (
        <InfoBox tone="warning">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex-1">Your payment is processing. This can take a minute.</span>
            <button type="button" className="btn-ghost" onClick={() => void checkAgain()}>
              Check again
            </button>
          </div>
          <ErrorText>{checkAgainError}</ErrorText>
        </InfoBox>
      )}
      {ret === 'canceled' && <InfoBox>Checkout canceled. You haven&apos;t been charged.</InfoBox>}

      {status.denied ? (
        <Denied />
      ) : status.error && !s ? (
        ret === 'confirming' || ret === 'processing' ? null : <LoadError message={status.error} onRetry={() => void status.reload()} />
      ) : !s ? (
        <Loading />
      ) : (
        <BillingBody
          s={s}
          kind={kind}
          id={id}
          openPortal={openPortal}
          onStatus={(next, message) => {
            status.setData(() => next);
            if (message) notify(message);
            void reloadAccount();
          }}
        />
      )}
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-text-muted">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

function BillingBody({
  s,
  kind,
  id,
  openPortal,
  onStatus,
}: {
  s: BillingStatus;
  kind: 'user' | 'org';
  id: string;
  openPortal: () => Promise<void>;
  onStatus: (s: BillingStatus, message?: string) => void;
}) {
  const [portalError, setPortalError] = useState<string | null>(null);
  const [portalBusy, setPortalBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const badge = planBadge(s);
  const live = s.interval !== null && s.hasCustomer && s.state !== 'restricted';
  const price = priceFor(pricing.plans, s.plan, s.interval);

  async function portal() {
    setPortalBusy(true);
    setPortalError(null);
    try {
      await openPortal();
    } catch (e) {
      setPortalError(errorMessage(e, 'billing'));
      setPortalBusy(false);
    }
  }

  const period = billingPeriodLabel(s.interval);
  const nextDate =
    s.state === 'trial' && s.trialEndsAt
      ? ['Trial ends', formatDate(s.trialEndsAt)]
      : s.state === 'grace' && s.graceUntil
        ? [trialEnded(s) ? 'Plan limits until' : 'Editing until', formatDate(s.graceUntil)]
        : s.cancelAtPeriodEnd && s.endsAt
          ? ['Cancels on', formatDate(s.endsAt)]
          : s.currentPeriodEnd
            ? ['Renews on', formatDate(s.currentPeriodEnd)]
            : null;

  return (
    <>
      {!s.canManage && <InfoBox>Only the company owner can change billing.</InfoBox>}
      {!s.configured && s.canManage && <InfoBox tone="warning">Billing is not set up on this server yet. Payments can&apos;t be taken.</InfoBox>}

      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))]">
        <section aria-labelledby="plan-h" className="flex flex-col gap-4 rounded-xl border border-accent bg-accent-bg p-6">
          <div className="text-[13px] text-text-muted">Current plan</div>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 id="plan-h" className="text-[26px] font-bold">
              {planName(s.plan)}
            </h2>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
          {(period || price || nextDate) && (
            <div className="flex flex-col gap-2">
              {period && <Row label="Billing period">{period}</Row>}
              {price && <Row label="Price">{price}</Row>}
              {nextDate && <Row label={nextDate[0]!}>{nextDate[1]}</Row>}
            </div>
          )}
          {s.canManage && live && (
            <div className="flex flex-col gap-1.5">
              <button type="button" className="btn-ghost self-start border-accent-strong-border" disabled={portalBusy} onClick={() => void portal()}>
                {s.interval === 'YEAR' ? 'Switch to monthly' : 'Switch to yearly'}
              </button>
              <span className="text-[13px] text-text-muted">Opens the billing portal, where the switch is made.</span>
            </div>
          )}
        </section>

        {kind === 'org' && s.seatsInUse && <SeatsCard s={s} kind={kind} id={id} live={live} onStatus={onStatus} />}
      </div>

      {s.canManage && showCheckout(s) && <ChoosePlan s={s} kind={kind} id={id} onStatus={onStatus} />}

      {s.canManage && s.hasCustomer && (
        <section aria-labelledby="pay-h" className="flex flex-col gap-3.5 rounded-xl border border-border bg-bg-elevated p-6">
          <h2 id="pay-h" className="text-lg font-semibold">
            Payment method and invoices
          </h2>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn-ghost" disabled={portalBusy} onClick={() => void portal()}>
              Update payment method
            </button>
            <button type="button" className="btn-ghost" disabled={portalBusy} onClick={() => void portal()}>
              View invoices
            </button>
            <button type="button" className="btn-ghost" disabled={portalBusy} onClick={() => void portal()}>
              Update billing details
            </button>
          </div>
          <p className="text-[13px] text-text-muted">Payments are handled by Polar, our merchant of record. Chita never stores card numbers.</p>
        </section>
      )}
      <ErrorText>{portalError}</ErrorText>

      {s.canManage && live && (
        <section aria-labelledby="cancel-h" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border p-6">
          <div className="flex-[1_1_320px]">
            <h2 id="cancel-h" className="text-lg font-semibold">
              {s.cancelAtPeriodEnd ? 'Subscription ends' : 'Cancel subscription'}
            </h2>
            <p className="text-text-muted">
              {s.cancelAtPeriodEnd
                ? `Your subscription ends on ${formatDate(s.endsAt ?? s.currentPeriodEnd)}. Resume it to keep ${planName(s.plan)}.`
                : `You keep ${planName(s.plan)} until ${formatDate(s.currentPeriodEnd)}. After that, workspaces over the Free limits become read-only. Nothing is deleted.`}
            </p>
          </div>
          {s.cancelAtPeriodEnd ? (
            <button type="button" className="btn-ghost" disabled={portalBusy} onClick={() => void portal()}>
              Resume subscription
            </button>
          ) : (
            <button type="button" className="btn-danger" onClick={() => setCancelOpen(true)}>
              Cancel subscription
            </button>
          )}
        </section>
      )}

      {cancelOpen && (
        <ConfirmDialog
          title={`Cancel ${planName(s.plan)}?`}
          body={`You keep ${planName(s.plan)} until ${formatDate(s.currentPeriodEnd)}. After that, workspaces over the Free limits become read-only. Nothing is deleted. You finish in the billing portal.`}
          cancelLabel="Keep subscription"
          confirmLabel="Cancel subscription"
          destructive
          errorContext="billing"
          onClose={() => setCancelOpen(false)}
          onConfirm={openPortal}
        />
      )}
    </>
  );
}

function SeatsCard({
  s,
  kind,
  id,
  live,
  onStatus,
}: {
  s: BillingStatus;
  kind: 'user' | 'org';
  id: string;
  live: boolean;
  onStatus: (s: BillingStatus, message?: string) => void;
}) {
  const used = s.seatsInUse?.used ?? 0;
  const max = s.seatsInUse?.max ?? null;
  const min = Math.max(1, used);
  const over = seatOverflow(used, max);
  const [value, setValue] = useState(s.seats);
  const [confirming, setConfirming] = useState(false);
  const editable = s.canManage && live;
  const changed = value !== s.seats;

  useEffect(() => setValue(s.seats), [s.seats]);

  const confirm = seatChangeConfirm(s.seats, value, s.currentPeriodEnd);
  return (
    <section aria-labelledby="seats-h" className="flex flex-col gap-3.5 rounded-xl border border-border bg-bg-elevated p-6">
      <h2 id="seats-h" className="text-[13px] font-normal text-text-muted">
        Seats
      </h2>
      {editable ? (
        <>
          <div className="flex flex-wrap items-center gap-4">
            <div role="group" aria-label="Number of seats" className="flex items-center rounded-lg border border-border bg-bg">
              <button
                type="button"
                aria-label="Remove a seat"
                className="h-11 w-11 text-xl disabled:opacity-40"
                disabled={value <= min}
                onClick={() => setValue((v) => Math.max(min, v - 1))}
              >
                −
              </button>
              <label htmlFor="seat-count" className="sr-only">
                Seats
              </label>
              <input
                id="seat-count"
                type="number"
                inputMode="numeric"
                min={min}
                max={10000}
                className="h-11 w-16 bg-transparent text-center text-[22px] font-bold [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                value={value}
                aria-describedby="seat-helper"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) setValue(Math.min(10000, Math.max(min, Math.round(n))));
                }}
              />
              <button type="button" aria-label="Add a seat" className="h-11 w-11 text-xl" disabled={value >= 10000} onClick={() => setValue((v) => v + 1)}>
                +
              </button>
            </div>
            <span className="text-text-muted">
              {used} in use · {Math.max(0, value - used)} free
            </span>
          </div>
          <Meter thick used={used} max={value} label={`${used} of ${value} seats used`} />
          <p id="seat-helper" className="text-text-muted">
            {seatHelper(used)} New seats are charged for the rest of the period.
          </p>
          <button type="button" className="btn-ghost mt-auto self-start" disabled={!changed} onClick={() => setConfirming(true)}>
            Update seats
          </button>
        </>
      ) : (
        <>
          <div className="flex items-baseline gap-2">
            <span className={`text-[26px] font-bold ${over ? 'text-warning' : ''}`}>{formatCount(used)}</span>
            <span className="text-text-muted">of {formatMax(max)} in use</span>
          </div>
          <Meter thick warn={!!over} used={used} max={max} label={`${used} of ${formatMax(max)} seats used`} />
          {over && (
            <>
              <p className="text-warning">{over}</p>
              {s.canManage && showCheckout(s) ? (
                <a href="#choose-h" className="link self-start py-1.5">
                  Choose a plan
                </a>
              ) : (
                !s.canManage && <p className="text-text-muted">Ask the company owner to choose a plan.</p>
              )}
            </>
          )}
          {s.state === 'trial' && !live && max !== null && (
            <p className="text-text-muted">The trial includes {max} seats. Choose how many to buy when you pick a plan.</p>
          )}
        </>
      )}
      {confirming && (
        <ConfirmDialog
          title={confirm.title}
          body={confirm.body}
          confirmLabel={confirm.confirm}
          destructive={value < s.seats}
          errorContext="seats"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            const res = await api.setSeats(kind, id, value);
            const { seatChange, ...next } = res;
            onStatus(next, seatChangeResult(seatChange));
          }}
        />
      )}
    </section>
  );
}

function ChoosePlan({
  s,
  kind,
  id,
  onStatus,
}: {
  s: BillingStatus;
  kind: 'user' | 'org';
  id: string;
  onStatus: (s: BillingStatus, message?: string) => void;
}) {
  const plan = kind === 'org' ? 'BUSINESS' : 'PRO';
  const def = PLANS[plan];
  const offered = (['YEAR', 'MONTH'] as Interval[]).filter((i) => s.intervals[i]);
  const [interval, setPeriod] = useState<Interval>(offered[0] ?? 'YEAR');
  const used = s.seatsInUse?.used ?? 1;
  const [seats, setSeats] = useState(Math.max(1, used, s.seats));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const price = priceFor(pricing.plans, plan, interval);
  const chargeLater = s.state === 'trial' && s.trialEndsAt ? formatDate(s.trialEndsAt) : null;

  async function startTrial() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.startTrial();
      onStatus(next, `Your ${PLAN_TRIAL_DAYS}-day Pro trial has started.`);
    } catch (e) {
      setError(errorMessage(e, 'billing'));
    } finally {
      setBusy(false);
    }
  }

  async function checkout() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.checkout(kind, id, { plan, interval, ...(kind === 'org' ? { seats } : {}) });
      window.location.assign(url);
    } catch (e) {
      setError(errorMessage(e, isApiError(e, 'SEATS_BELOW_USED') ? 'seats' : 'billing'));
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="choose-h" className="flex flex-col gap-4 rounded-xl border border-border bg-bg-elevated p-6">
      <h2 id="choose-h" className="text-lg font-semibold">
        {s.canStartTrial ? planName(plan) : 'Choose a plan'}
      </h2>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-text-soft">
        {kind === 'org' && <li>{formatCount(def.teams)} teams, priced per seat</li>}
        <li>{formatCount(def.workspaces)} synced workspaces</li>
        <li>{formatCount(def.requestsPerWorkspace)} requests per workspace</li>
        <li>{def.changeHistoryDays} days of change history</li>
      </ul>
      {s.canStartTrial && (
        <div className="flex flex-col gap-1.5">
          <button type="button" className="btn-account self-start" disabled={busy} onClick={() => void startTrial()}>
            Start {PLAN_TRIAL_DAYS}-day Pro trial
          </button>
          <span className="text-[13px] text-text-muted">No card needed. Or buy now below.</span>
        </div>
      )}
      {offered.length === 0 ? (
        <p className="text-text-muted">Plans can&apos;t be bought on this server yet.</p>
      ) : (
        <>
          <fieldset role="radiogroup" aria-label="Billing period" className="flex flex-wrap gap-2">
            {offered.map((i) => (
              <label
                key={i}
                className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border px-4 ${
                  interval === i ? 'border-accent bg-accent-bg' : 'border-border'
                }`}
              >
                <input type="radio" name="interval" value={i} checked={interval === i} onChange={() => setPeriod(i)} className="accent-accent" />
                {i === 'YEAR' ? 'Yearly' : 'Monthly'}
              </label>
            ))}
          </fieldset>
          {kind === 'org' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="checkout-seats" className="text-[14px] font-medium">
                Seats
              </label>
              <input
                id="checkout-seats"
                type="number"
                min={Math.max(1, used)}
                max={10000}
                className="input w-32"
                value={seats}
                aria-describedby="checkout-seats-hint"
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) setSeats(Math.min(10000, Math.max(Math.max(1, used), Math.round(n))));
                }}
              />
              <span id="checkout-seats-hint" className="text-[13px] text-text-muted">
                At least the {used} in use.
              </span>
            </div>
          )}
          {price && (
            <p>
              {price}
              {kind === 'org' && ` × ${seats} ${seats === 1 ? 'seat' : 'seats'}`}
              {chargeLater && <span className="text-text-muted"> You won&apos;t be charged until {chargeLater}.</span>}
            </p>
          )}
          <button
            type="button"
            className={s.canStartTrial ? 'btn-ghost self-start' : 'btn-account self-start'}
            disabled={busy || !s.configured}
            onClick={() => void checkout()}
          >
            {s.trialUsed && kind === 'user' && s.plan === 'FREE' ? 'Upgrade to Pro' : 'Continue to payment'}
          </button>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
