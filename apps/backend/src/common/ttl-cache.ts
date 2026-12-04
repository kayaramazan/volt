/**
 * Bounded cache with a per-entry TTL. No timers: an entry is checked when
 * read, and the oldest entry is dropped when the cache is full, so memory is
 * at most `max` small entries.
 */
export class TtlCache<V> {
  private readonly map = new Map<string, { v: V; exp: number }>();

  constructor(
    private readonly max: number,
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.map.size;
  }

  get(key: string): V | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.exp <= this.now()) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh recency (Map keeps insertion order).
    this.map.delete(key);
    this.map.set(key, e);
    return e.v;
  }

  set(key: string, v: V): void {
    this.map.delete(key);
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value as string);
    this.map.set(key, { v, exp: this.now() + this.ttlMs });
  }

  delete(key: string): void {
    this.map.delete(key);
  }
}
