// Polar (polar.sh) client: the five API calls billing needs, over fetch, and
// the webhook signature check. No SDK: `@polar-sh/sdk` needs Node 24 and this
// backend runs on Node 20+. One instance for the life of the process. If
// POLAR_ACCESS_TOKEN is unset, `getPolar` throws `STRIPE_NOT_CONFIGURED` (the
// wire code released desktops know) so controllers answer a clean 503 and the
// rest of the backend keeps working in self-hosted and dev setups.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { AppError } from '../common/app.error';

// ─────────────────────────────────────────────────────────
// Shapes (the fields we read; Polar sends more)
// ─────────────────────────────────────────────────────────

export interface PolarSubscription {
  id: string;
  /** incomplete | incomplete_expired | trialing | active | past_due | canceled | unpaid | paused | trial_ended */
  status: string;
  customer_id: string;
  product_id: string;
  /** Seat-based products only; null otherwise. */
  seats?: number | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean | null;
  trial_end?: string | null;
  metadata?: Record<string, unknown> | null;
  /** A change scheduled for the next period (`proration_behavior: next_period`). */
  pending_update?: { seats?: number | null; product_id?: string | null; applies_at?: string | null } | null;
}

export interface PolarCheckout {
  id: string;
  url: string;
  status?: string;
  /** Not filled in on a succeeded checkout in practice (sandbox, 2026-12-10): find it by customer. */
  subscription_id?: string | null;
  customer_id?: string | null;
  product_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface PolarCheckoutCreate {
  products: string[];
  external_customer_id?: string;
  customer_id?: string;
  customer_email?: string;
  metadata?: Record<string, string>;
  /** Seat-based products: the preset count, and the lowest the buyer may pick. */
  seats?: number;
  min_seats?: number;
  success_url?: string;
  return_url?: string;
  allow_discount_codes?: boolean;
  allow_trial?: boolean;
  trial_interval?: 'day' | 'week' | 'month' | 'year';
  trial_interval_count?: number;
}

export type PolarSubscriptionUpdate =
  | { seats: number; proration_behavior: 'invoice' | 'prorate' | 'next_period' }
  | { pending_update: null };

export interface PolarCallOptions {
  timeoutMs?: number;
}

export interface PolarClient {
  subscriptions: {
    get(id: string): Promise<PolarSubscription>;
    /** A customer's subscriptions, newest first (by Polar id or our external id). */
    list(query: { customer_id?: string; external_customer_id?: string }): Promise<{ items: PolarSubscription[] }>;
    update(id: string, body: PolarSubscriptionUpdate, opts?: PolarCallOptions): Promise<PolarSubscription>;
  };
  checkouts: {
    create(body: PolarCheckoutCreate): Promise<PolarCheckout>;
    get(id: string): Promise<PolarCheckout>;
  };
  customerSessions: {
    /** `member_id` is required for a team customer (one that bought a seat-based product). */
    create(body: { customer_id: string; member_id?: string; return_url?: string }): Promise<{ customer_portal_url: string }>;
  };
  customers: {
    /** Members of a team customer with this role. */
    members(customerId: string, role: 'owner'): Promise<{ items: { id: string; role: string }[] }>;
  };
}

export interface PolarEvent {
  type: string;
  timestamp?: string;
  data: Record<string, unknown>;
}

// ─────────────────────────────────────────────────────────
// Errors
// ─────────────────────────────────────────────────────────

export type PolarErrorType =
  | 'PolarConnectionError' // no answer (network, DNS, timeout)
  | 'PolarAPIError' // 5xx
  | 'PolarRateLimitError' // 429
  | 'PolarAuthenticationError' // 401, 403: our token or its scopes
  | 'PolarRequestError'; // any other 4xx: our request is wrong

/** `type` is read by the exception filter (no instanceof: the client is faked in tests). */
export class PolarError extends Error {
  constructor(
    readonly type: PolarErrorType,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = type;
  }
}

function errorTypeOf(status: number): PolarErrorType {
  if (status === 429) return 'PolarRateLimitError';
  if (status >= 500) return 'PolarAPIError';
  if (status === 401 || status === 403) return 'PolarAuthenticationError';
  return 'PolarRequestError';
}

// ─────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────

export interface PolarConfig {
  accessToken: string;
  webhookSecret: string | null;
  /** API origin: production, or the sandbox when POLAR_SERVER=sandbox. */
  baseUrl: string;
}

const BASE_URLS = { production: 'https://api.polar.sh', sandbox: 'https://sandbox-api.polar.sh' } as const;
const DEFAULT_TIMEOUT_MS = 15_000;
/**
 * API version the client is written against. Without the header Polar uses
 * its "Current" version, which moves every quarter. The webhook endpoint is
 * pinned separately (its api_version setting in Polar).
 */
export const POLAR_API_VERSION = '2026-10';

export function getPolarConfig(): PolarConfig {
  const accessToken = process.env.POLAR_ACCESS_TOKEN ?? '';
  if (!accessToken) {
    throw new AppError(
      'STRIPE_NOT_CONFIGURED',
      503,
      'Billing is disabled on this backend (POLAR_ACCESS_TOKEN is unset).',
    );
  }
  const server = process.env.POLAR_SERVER === 'sandbox' ? 'sandbox' : 'production';
  return {
    accessToken,
    webhookSecret: process.env.POLAR_WEBHOOK_SECRET || null,
    baseUrl: BASE_URLS[server],
  };
}

export function isBillingConfigured(): boolean {
  return Boolean(process.env.POLAR_ACCESS_TOKEN);
}

/** Base URL of the web account area (checkout success/return and portal return). */
export function webAppUrl(): string {
  const explicit = process.env.WEB_APP_URL;
  if (explicit) return explicit.replace(/\/+$/, '');
  const first = (process.env.WEB_ORIGINS ?? '').split(',').map((s) => s.trim()).find(Boolean);
  return first ?? 'https://volt.dev';
}

// ─────────────────────────────────────────────────────────
// HTTP client
// ─────────────────────────────────────────────────────────

class HttpPolarClient implements PolarClient {
  constructor(private readonly cfg: PolarConfig) {}

  private async call<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, opts: PolarCallOptions = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.cfg.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.cfg.accessToken}`,
          Accept: 'application/json',
          'Polar-Version': POLAR_API_VERSION,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (e) {
      throw new PolarError('PolarConnectionError', 0, `Polar ${method} ${path}: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 500);
      throw new PolarError(errorTypeOf(res.status), res.status, `Polar ${method} ${path}: ${res.status} ${detail}`);
    }
    return (await res.json()) as T;
  }

  subscriptions = {
    get: (id: string) => this.call<PolarSubscription>('GET', `/v1/subscriptions/${encodeURIComponent(id)}`),
    list: (query: { customer_id?: string; external_customer_id?: string }) => {
      const q = new URLSearchParams({ sorting: '-started_at', limit: '10' });
      if (query.customer_id) q.set('customer_id', query.customer_id);
      if (query.external_customer_id) q.set('external_customer_id', query.external_customer_id);
      return this.call<{ items: PolarSubscription[] }>('GET', `/v1/subscriptions/?${q}`);
    },
    update: (id: string, body: PolarSubscriptionUpdate, opts?: PolarCallOptions) =>
      this.call<PolarSubscription>('PATCH', `/v1/subscriptions/${encodeURIComponent(id)}`, body, opts),
  };

  checkouts = {
    create: (body: PolarCheckoutCreate) => this.call<PolarCheckout>('POST', '/v1/checkouts/', body),
    get: (id: string) => this.call<PolarCheckout>('GET', `/v1/checkouts/${encodeURIComponent(id)}`),
  };

  customerSessions = {
    create: (body: { customer_id: string; member_id?: string; return_url?: string }) =>
      this.call<{ customer_portal_url: string }>('POST', '/v1/customer-sessions/', body),
  };

  customers = {
    members: (customerId: string, role: 'owner') =>
      this.call<{ items: { id: string; role: string }[] }>(
        'GET',
        `/v1/customers/${encodeURIComponent(customerId)}/members?${new URLSearchParams({ role, limit: '1' })}`,
      ),
  };
}

let _client: PolarClient | null = null;

/** Test seam: replaces the Polar client (no network in tests). Pass null to reset. */
export function setPolarClientForTests(client: unknown): void {
  _client = client as PolarClient | null;
}

export function getPolar(): PolarClient {
  if (_client) return _client;
  _client = new HttpPolarClient(getPolarConfig());
  return _client;
}

// ─────────────────────────────────────────────────────────
// Webhook signature (Standard Webhooks)
// ─────────────────────────────────────────────────────────

export interface WebhookHeaders {
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
}

/** Polar rejects nothing older itself; this is the Standard Webhooks default. */
export const WEBHOOK_TOLERANCE_MS = 5 * 60_000;

/**
 * The HMAC keys a secret may stand for. Polar signs with the Standard
 * Webhooks scheme: the key is the base64 payload after `whsec_`. Endpoints
 * created before September 2026 used the UTF-8 bytes of the whole secret
 * instead, so both are tried (as Polar's own SDK does).
 */
function signingKeys(secret: string): Buffer[] {
  const keys = [Buffer.from(secret, 'utf8')];
  if (secret.startsWith('whsec_')) {
    const decoded = Buffer.from(secret.slice('whsec_'.length), 'base64');
    if (decoded.length > 0) keys.push(decoded);
  }
  return keys;
}

/** `v1,<base64>` for the given key: the value of one `webhook-signature` entry. */
export function signWebhook(key: Buffer, id: string, timestamp: string, rawBody: Buffer | string): string {
  const mac = createHmac('sha256', key);
  mac.update(`${id}.${timestamp}.`);
  mac.update(rawBody);
  return `v1,${mac.digest('base64')}`;
}

/**
 * Checks `webhook-id`, `webhook-timestamp` and `webhook-signature` against
 * the raw body and returns the parsed event. 400 MISSING_SIGNATURE when a
 * header is absent, 400 INVALID_SIGNATURE when the signature or the
 * timestamp (5 minutes either way) does not hold.
 */
export function verifyPolarWebhook(
  rawBody: Buffer,
  headers: WebhookHeaders,
  secret: string,
  now: number = Date.now(),
): PolarEvent {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) throw new AppError('MISSING_SIGNATURE', 400);
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now - seconds * 1000) > WEBHOOK_TOLERANCE_MS) {
    throw new AppError('INVALID_SIGNATURE', 400, 'Webhook timestamp outside the tolerance.');
  }
  const given = signature.split(' ').filter((s) => s.startsWith('v1,')).map((s) => Buffer.from(s));
  const matches = signingKeys(secret).some((key) => {
    const expected = Buffer.from(signWebhook(key, id, timestamp, rawBody));
    return given.some((g) => g.length === expected.length && timingSafeEqual(g, expected));
  });
  if (!matches) throw new AppError('INVALID_SIGNATURE', 400, 'Webhook signature does not match.');
  let event: unknown;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new AppError('INVALID_SIGNATURE', 400, 'Webhook body is not JSON.');
  }
  const e = event as Partial<PolarEvent> | null;
  if (!e || typeof e.type !== 'string' || typeof e.data !== 'object' || e.data === null) {
    throw new AppError('INVALID_SIGNATURE', 400, 'Webhook body is not an event.');
  }
  return e as PolarEvent;
}
