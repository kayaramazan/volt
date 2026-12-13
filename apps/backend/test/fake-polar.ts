// A fake Polar client for billing tests (no network). Subscriptions and
// checkouts are plain objects in Polar's API shape; `update` applies the same
// rules Polar documents: `next_period` parks the change in `pending_update`,
// `invoice` and `prorate` apply it at once, `{ pending_update: null }` drops a
// parked change. Every call is logged in `calls`.
import { createHmac } from 'node:crypto';

const DAY = 86_400_000;

export interface FakeRemoteSub {
  id: string;
  status: string;
  customer_id: string;
  product_id: string;
  seats: number | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  trial_end: string | null;
  metadata: Record<string, string>;
  pending_update: { seats: number | null } | null;
}

export interface FakeCheckout {
  id: string;
  url?: string;
  status?: string;
  metadata: Record<string, string>;
  subscription_id: string | null;
  customer_id: string | null;
}

export interface RemoteSubOptions {
  status?: string;
  /** Polar product id (the test env maps prod_pm / prod_py / prod_bm / prod_by). */
  product?: string;
  seats?: number | null;
  /** [accountKind, accountId] written to metadata, as checkout does. */
  acct?: [string, string];
  customer?: string;
  periodEnd?: number;
  trialEnd?: number | null;
}

/** Product ids the tests put in POLAR_PRODUCT_*. */
export const POLAR_TEST_ENV = {
  POLAR_ACCESS_TOKEN: 'polar_oat_fake',
  POLAR_PRODUCT_PRO_MONTHLY: 'prod_pm',
  POLAR_PRODUCT_PRO_YEARLY: 'prod_py',
  POLAR_PRODUCT_BUSINESS_MONTHLY: 'prod_bm',
  POLAR_PRODUCT_BUSINESS_YEARLY: 'prod_by',
} as const;

export function makeFakePolar(now: () => number = Date.now) {
  const remote: Record<string, FakeRemoteSub> = {};
  const sessions: Record<string, FakeCheckout> = {};
  const calls: { op: string; args: unknown }[] = [];
  /** Test hooks: `beforeCall` runs first in every call (throw to simulate an
   *  outage); `beforeUpdate` runs inside `subscriptions.update` before it
   *  applies (await a gate, or throw). */
  const hooks: {
    beforeCall?: (op: string) => void | Promise<void>;
    beforeUpdate?: (id: string, body: unknown) => void | Promise<void>;
  } = {};

  const sub = (id: string): FakeRemoteSub => {
    const s = remote[id];
    if (!s) throw Object.assign(new Error(`no such subscription ${id}`), { type: 'PolarRequestError', status: 404 });
    return s;
  };

  const client = {
    subscriptions: {
      get: async (id: string) => {
        calls.push({ op: 'subscriptions.get', args: id });
        await hooks.beforeCall?.('subscriptions.get');
        return structuredClone(sub(id));
      },
      list: async (q: { customer_id?: string; external_customer_id?: string }) => {
        calls.push({ op: 'subscriptions.list', args: q });
        await hooks.beforeCall?.('subscriptions.list');
        // The external id is the one checkout set: `${accountKind}:${accountId}`.
        const ext = (s: FakeRemoteSub) => `${s.metadata.accountKind}:${s.metadata.accountId}`;
        const items = Object.values(remote)
          .filter((s) => (q.customer_id ? s.customer_id === q.customer_id : ext(s) === q.external_customer_id))
          .reverse();
        return { items: structuredClone(items) };
      },
      update: async (
        id: string,
        body: { seats?: number; proration_behavior?: string; pending_update?: null },
        opts?: unknown,
      ) => {
        calls.push({ op: 'subscriptions.update', args: body });
        calls.push({ op: 'subscriptions.update.opts', args: opts });
        await hooks.beforeCall?.('subscriptions.update');
        await hooks.beforeUpdate?.(id, body);
        const s = sub(id);
        if ('pending_update' in body && body.pending_update === null) s.pending_update = null;
        else if (body.proration_behavior === 'next_period') s.pending_update = { seats: body.seats ?? null };
        else if (body.seats !== undefined) {
          s.seats = body.seats;
          s.pending_update = null;
        }
        return structuredClone(s);
      },
    },
    checkouts: {
      create: async (body: unknown) => {
        calls.push({ op: 'checkout.create', args: body });
        await hooks.beforeCall?.('checkouts.create');
        return { id: 'co_new', url: 'https://checkout.test/co_new' };
      },
      get: async (id: string) => {
        calls.push({ op: 'checkout.get', args: id });
        await hooks.beforeCall?.('checkouts.get');
        const c = sessions[id];
        if (!c) throw Object.assign(new Error(`no such checkout ${id}`), { type: 'PolarRequestError', status: 404 });
        return structuredClone(c);
      },
    },
    customerSessions: {
      create: async (body: unknown) => {
        calls.push({ op: 'portal.create', args: body });
        await hooks.beforeCall?.('customerSessions.create');
        return { customer_portal_url: 'https://portal.test/x' };
      },
    },
    customers: {
      members: async (customerId: string, role: string) => {
        calls.push({ op: 'customers.members', args: { customerId, role } });
        await hooks.beforeCall?.('customers.members');
        return { items: [{ id: `mem_owner_${customerId}`, role: 'owner' }] };
      },
    },
  };

  /** Puts a subscription on the fake Polar. Defaults: active, yearly Business, 1 seat, period ends in 30 days. */
  const remoteSub = (id: string, o: RemoteSubOptions = {}): FakeRemoteSub => {
    remote[id] = {
      id,
      status: o.status ?? 'active',
      customer_id: o.customer ?? 'cus_1',
      product_id: o.product ?? 'prod_by',
      seats: o.seats === undefined ? 1 : o.seats,
      current_period_end: new Date(o.periodEnd ?? now() + 30 * DAY).toISOString(),
      cancel_at_period_end: false,
      trial_end: o.trialEnd ? new Date(o.trialEnd).toISOString() : null,
      metadata: o.acct ? { accountKind: o.acct[0], accountId: o.acct[1] } : {},
      pending_update: null,
    };
    return remote[id]!;
  };

  const reset = () => {
    for (const k of Object.keys(remote)) delete remote[k];
    for (const k of Object.keys(sessions)) delete sessions[k];
    calls.length = 0;
    delete hooks.beforeCall;
    delete hooks.beforeUpdate;
  };

  return { client, remote, sessions, calls, hooks, remoteSub, reset };
}

/** A webhook event as `AccountBillingService.handleEvent` receives it. */
export const polarEvent = (type: string, data: Record<string, unknown>) => ({
  type,
  timestamp: new Date().toISOString(),
  data,
});

/** Standard Webhooks headers for `payload`, signed as Polar signs (`whsec_<base64 key>`). */
export function signPolarWebhook(
  payload: string,
  secret: string,
  opts: { id?: string; timestamp?: number } = {},
): Record<string, string> {
  const id = opts.id ?? `msg_${Math.random().toString(36).slice(2)}`;
  const timestamp = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const sig = createHmac('sha256', key).update(`${id}.${timestamp}.${payload}`).digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${sig}` };
}
