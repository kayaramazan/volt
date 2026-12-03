/**
 * Bounded fixed-window counter. No timers: expired entries are dropped when
 * touched, and when the map is full it first sweeps expired entries, then
 * evicts the oldest key that is not limited (a locked key is only evicted
 * when every key is locked). Worst case ~maxKeys small
 * objects (about 1 MB at the 10k default).
 *
 * Per-process only; the backend runs as a single instance (F2.md).
 */
export interface FixedWindowLimiterOptions {
  max: number;
  windowMs: number;
  maxKeys?: number;
  /** Injectable clock for tests. */
  now?: () => number;
  /**
   * Lockout mode: the hit that reaches `max` (and any later counted hit)
   * restarts the window, so the key stays limited for a full `windowMs`
   * from the last counted hit instead of until the window that began with
   * the first hit ends.
   */
  lockOnLimit?: boolean;
}

interface Entry {
  count: number;
  resetAt: number;
}

export interface LimitResult {
  allowed: boolean;
  /** Milliseconds until the window for this key resets (0 when unknown). */
  retryAfterMs: number;
}

export class FixedWindowLimiter {
  private readonly entries = new Map<string, Entry>();
  private readonly max: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;
  private readonly lockOnLimit: boolean;

  constructor(opts: FixedWindowLimiterOptions) {
    if (opts.max < 1 || opts.windowMs <= 0) throw new Error('invalid limiter options');
    this.max = opts.max;
    this.windowMs = opts.windowMs;
    this.maxKeys = Math.max(1, opts.maxKeys ?? 10_000);
    this.now = opts.now ?? Date.now;
    this.lockOnLimit = opts.lockOnLimit ?? false;
  }

  /** Number of tracked keys (for tests and diagnostics). */
  get size(): number {
    return this.entries.size;
  }

  /** True when `key` has used up its window. Does not count a hit. */
  isLimited(key: string): boolean {
    const e = this.live(key);
    return !!e && e.count >= this.max;
  }

  /**
   * Counts one hit. `allowed` is false once `max` hits were counted in the
   * current window; the key stays limited until the window resets.
   */
  hit(key: string): LimitResult {
    const now = this.now();
    let e = this.live(key);
    if (!e) {
      this.makeRoom(now);
      e = { count: 0, resetAt: now + this.windowMs };
      this.entries.set(key, e);
    }
    if (e.count < this.max) {
      e.count += 1;
      if (this.lockOnLimit && e.count >= this.max) e.resetAt = now + this.windowMs;
      return { allowed: true, retryAfterMs: 0 };
    }
    if (this.lockOnLimit) e.resetAt = now + this.windowMs; // re-lock
    return { allowed: false, retryAfterMs: e.resetAt - now };
  }

  /** Clears the key, e.g. after a successful login. */
  reset(key: string): void {
    this.entries.delete(key);
  }

  private live(key: string): Entry | undefined {
    const e = this.entries.get(key);
    if (e && e.resetAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return e;
  }

  /**
   * One pass: drops expired entries and remembers the oldest key that is not
   * currently limited. That one is evicted first, so flooding the map with
   * fresh keys can never push out a locked key. Only when every live key is
   * limited does the oldest locked key go. Still bounded at maxKeys.
   */
  private makeRoom(now: number): void {
    if (this.entries.size < this.maxKeys) return;
    let oldestUnlimited: string | undefined;
    for (const [k, e] of this.entries) {
      if (e.resetAt <= now) this.entries.delete(k);
      else if (oldestUnlimited === undefined && e.count < this.max) oldestUnlimited = k;
    }
    if (this.entries.size < this.maxKeys) return;
    // Map iterates in insertion order, so the first key is the oldest.
    const victim = oldestUnlimited ?? (this.entries.keys().next().value as string);
    this.entries.delete(victim);
  }
}

/**
 * Limiter key for a client address (8b second pass): IPv4 as-is, IPv6 by its
 * /64 prefix (one subscriber usually holds a whole /64), IPv4-mapped IPv6
 * (::ffff:a.b.c.d) as the IPv4 address.
 */
export function ipKey(ip: string): string {
  const raw = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!raw.includes(':')) return raw;
  const mapped = /^[0:]*:ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(raw);
  if (mapped) return mapped[1]!;
  const [head, tail] = raw.split('::') as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = tail !== undefined && tail !== '' ? tail.split(':') : [];
  const groups =
    tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return raw;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
