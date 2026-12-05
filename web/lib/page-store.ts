// The page cache's store (lib/page-cache.ts) as plain data, with no server, clock or database: what is kept, under
// which data version, what a lookup serves (hit, stale or miss), what goes first when memory runs short, and the
// queue of background re-renders. Unit-tested in lib/__tests__/page-store.test.ts.
//
// Stale-while-revalidate (incident 21 Nov 2026, docs/incidents/2026-11-21-site-busy-during-rollout.md): a new data
// version (a data load, `synced_at`, or a live admin edit, `edited_at`: lib/db.ts dataVersion) no longer empties
// the cache. The pages of the old version stay and are served as "stale" while their fresh copy is rendered in the
// background; a fresh copy replaces the stale one only when it rendered cleanly (renderOutcome: a clean 200), so a
// failed or timed-out re-render never replaces a good page. A page is stale from the moment it stops
// being current: its version was superseded, or it is older than the TTL. It is served stale for at most
// `maxStaleMs` after that; then it is expired, dropped, and the next request renders it on demand as before.
//
// Pages kept on disk (lib/page-disk.ts) come back at start through `restore`, with the old versions' replacement
// times, stale until the database confirms a version (`firstVersion` says what that does to them); onPut / onDrop
// keep the disk in step with memory.

/** What the store needs to know about a kept page. */
export interface StoredPage {
  at: number; // when it was rendered
  synced: string; // the data version it was rendered under
  bytes: number; // its size in memory (compressed body)
  retryAt?: number; // a background re-render failed: not tried again before this time
}

export type Freshness = "fresh" | "stale" | "expired";

export interface StoreOptions {
  maxBytes: number;
  maxEntries: number;
  ttlMs: number; // a page of the current version is fresh this long
  maxStaleMs: number; // how long a page is served stale after it stopped being fresh
  retryMs?: number; // how long a failed re-render waits before it is tried again (default 60 s)
  now?: () => number;
  // The disk copy (lib/page-disk.ts): called when a page is kept (put) and whenever one leaves the store (dropped,
  // evicted, expired, or replaced by `put`, which then calls onPut for its new copy).
  onPut?: (key: string, page: StoredPage) => void;
  onDrop?: (key: string) => void;
  // Hot pages (for instance unfiltered top-level routes) kept ahead of unpinned pages during eviction.
  isPinned?: (key: string) => boolean;
}

/**
 * Whether a page is fresh (the current version, younger than the TTL), stale (served while it is re-rendered) or
 * expired (no longer served). `superseded` maps each old version to when it stopped being the current one.
 */
export function freshness(p: StoredPage, current: string | null, superseded: ReadonlyMap<string, number>, now: number, o: Pick<StoreOptions, "ttlMs" | "maxStaleMs">): Freshness {
  let staleSince = p.at + o.ttlMs;
  if (p.synced !== current) staleSince = Math.min(staleSince, superseded.get(p.synced) ?? -Infinity);
  if (now < staleSince) return "fresh";
  return now - staleSince < o.maxStaleMs ? "stale" : "expired";
}

/**
 * The keys to drop so the store fits `maxBytes` and `maxEntries`, given its pages least recently used first: every
 * expired page, then non-pinned stale, non-pinned fresh, pinned stale, and pinned fresh (each tier least recently
 * used first).
 */
export function evictKeys(
  entries: Iterable<[string, { bytes: number; freshness: Freshness; pinned?: boolean }]>,
  bytes: number,
  count: number,
  o: Pick<StoreOptions, "maxBytes" | "maxEntries">,
): string[] {
  const out: string[] = [];
  const stale: [string, number][] = [];
  const fresh: [string, number][] = [];
  const pinnedStale: [string, number][] = [];
  const pinnedFresh: [string, number][] = [];
  for (const [k, e] of entries) {
    if (e.freshness === "expired") {
      out.push(k);
      bytes -= e.bytes;
      count--;
    } else if (e.pinned) {
      (e.freshness === "stale" ? pinnedStale : pinnedFresh).push([k, e.bytes]);
    } else {
      (e.freshness === "stale" ? stale : fresh).push([k, e.bytes]);
    }
  }
  for (const [k, b] of [...stale, ...fresh, ...pinnedStale, ...pinnedFresh]) {
    if (bytes <= o.maxBytes && count <= o.maxEntries) break;
    out.push(k);
    bytes -= b;
    count--;
  }
  return out;
}

/**
 * What the database's first version after a start does to the pages read from disk (lib/page-disk.ts), which were
 * current for `disk` (`""`: unknown): the same version makes them fresh; otherwise (a data load while the site was
 * down) they are stale, served while re-rendered, as after any data load.
 */
export function firstVersion(disk: string, db: string): "fresh" | "stale" {
  return disk === db ? "fresh" : "stale";
}

/** How a render ended, as lib/page-cache.ts sees it. */
export interface RenderResult {
  status: number;
  cut: boolean; // the response never finished (the asker went away, a timeout)
  queryFailed: boolean; // a database query failed meanwhile (the page may be the error page)
  versionChanged: boolean; // a newer data version came meanwhile: the page belongs to neither
  keepable: boolean; // a clean response the cache may keep (lib/page-cache-rules.ts keepable, size, encoding)
}

/**
 * What a render does to the copy under its key:
 * - keep: a clean 200, which replaces it;
 * - retry: a failure (5xx, a failed query, cut off): the copy, stale or not, stays and is served; tried again later;
 * - drop: a clean answer that is not a page to keep (a 404 or a redirect: a hidden event, a merged archetype):
 *   the old copy goes, so the next request gets the new answer rendered on demand;
 * - leave: a newer data version came meanwhile; nothing changes (its own re-render follows).
 */
export function renderOutcome(r: RenderResult): "keep" | "retry" | "drop" | "leave" {
  if (r.versionChanged) return "leave";
  if (r.cut || r.queryFailed || r.status >= 500 || r.status === 429 || r.status === 0) return "retry";
  if (r.status === 200 && r.keepable) return "keep";
  return "drop";
}

/**
 * When a render is over, from the response's events (lib/page-cache.ts render): the render's turn and its inflight
 * entry are freed only then. "finish": the response was sent (finished). "close" before it: the asker went away, but
 * Next.js may still be rendering, so it is over only once Next.js ends the response ("end"; cut), or never: then the
 * caller gives up after a while (`abandon`). Each call returns how the render ended, once, or null while it goes on.
 */
export class RenderEnd {
  private ended = false;
  private cut = false;
  private settled = false;

  private settle(finished: boolean): { finished: boolean } | null {
    if (this.settled) return null;
    this.settled = true;
    return { finished };
  }

  /** Next.js called res.end. */
  end(): { finished: boolean } | null {
    this.ended = true;
    return this.cut ? this.settle(false) : null;
  }

  /** The response was sent. */
  finish(): { finished: boolean } | null {
    return this.settle(true);
  }

  /** The connection closed; `writableFinished`: after the response was sent. */
  close(writableFinished: boolean): { finished: boolean } | null {
    if (writableFinished || this.settled) return null;
    this.cut = true;
    return this.ended ? this.settle(false) : null;
  }

  /** Waiting for Next.js to end it after a close took too long. */
  abandon(): { finished: boolean } | null {
    return this.settle(false);
  }

  /** Whether the asker went away and Next.js has not ended the response yet (the caller then starts its timer). */
  get waiting(): boolean {
    return this.cut && !this.ended && !this.settled;
  }
}

export type Lookup<P> = { state: "hit"; page: P } | { state: "stale"; page: P } | { state: "miss" };

export class PageStore<P extends StoredPage> {
  readonly pages = new Map<string, P>(); // least recently used first
  readonly superseded = new Map<string, number>(); // old version -> when it stopped being current
  current: string | null = null;
  bytes = 0;
  private readonly o: StoreOptions;
  private readonly now: () => number;

  constructor(o: StoreOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
  }

  freshness(p: P): Freshness {
    return freshness(p, this.current, this.superseded, this.now(), this.o);
  }

  /** Adopt a data version; true when it is a new one. The pages of the old one stay, stale from now. */
  setVersion(v: string): boolean {
    if (v === this.current) return false;
    if (this.current !== null) this.superseded.set(this.current, this.now());
    this.superseded.delete(v);
    this.current = v;
    this.settleVersions();
    return true;
  }

  /**
   * Take back the pages read from disk at start (lib/page-disk.ts), least recently used first, with when the older
   * versions were replaced, as the previous process left them. No version is current until the database confirms
   * one (setVersion): until then every page is stale, the version the previous process had included (from now), so
   * nothing from disk is served as a hit before the database has answered. Nothing is written back; what does not
   * fit, or is expired, is dropped (onDrop).
   */
  restore(pages: Iterable<[string, P]>, superseded: Iterable<[string, number]>): void {
    for (const [v, t] of superseded) if (v !== this.current && !this.superseded.has(v)) this.superseded.set(v, t);
    for (const [k, p] of pages) {
      this.remove(k);
      this.pages.set(k, p);
      this.bytes += p.bytes;
    }
    this.settleVersions();
  }

  /** After a version change or a restore: old versions without a replacement time get now, then evict, then forget unused ones. */
  private settleVersions(): void {
    const now = this.now();
    for (const p of this.pages.values()) if (p.synced !== this.current && !this.superseded.has(p.synced)) this.superseded.set(p.synced, now);
    this.evict();
    // Forget old versions no page belongs to any more.
    const used = new Set([...this.pages.values()].map((p) => p.synced));
    for (const s of this.superseded.keys()) if (!used.has(s)) this.superseded.delete(s);
  }

  /**
   * What a request gets: a fresh page (most recently used now), a stale one (to serve while it is re-rendered), or
   * nothing. With `allowExpired`, an expired copy is kept and returned as stale (stale-if-error under load) instead
   * of being dropped.
   */
  lookup(key: string, opts?: { allowExpired?: boolean }): Lookup<P> {
    const p = this.pages.get(key);
    if (!p) return { state: "miss" };
    const f = this.freshness(p);
    if (f === "expired" && !opts?.allowExpired) {
      this.drop(key);
      return { state: "miss" };
    }
    this.pages.delete(key);
    this.pages.set(key, p);
    return f === "fresh" ? { state: "hit", page: p } : { state: "stale", page: p };
  }

  /** The page under `key` without touching its place or dropping it. */
  peek(key: string): P | undefined {
    return this.pages.get(key);
  }

  /** Keep a cleanly rendered page (it replaces whatever was under `key`), then fit the bounds. */
  put(key: string, page: P): void {
    this.remove(key);
    this.pages.set(key, page);
    this.bytes += page.bytes;
    this.o.onPut?.(key, page);
    if (this.bytes > this.o.maxBytes || this.pages.size > this.o.maxEntries) this.evict();
  }

  /** A re-render of `key` did not give a page to keep: the copy there (if any) stays, and is not tried again for a while. */
  failed(key: string): void {
    const p = this.pages.get(key);
    if (p) p.retryAt = this.now() + (this.o.retryMs ?? 60_000);
  }

  /** Whether `key` holds a stale page that may be re-rendered now. */
  wantsRevalidation(key: string): boolean {
    const p = this.pages.get(key);
    return !!p && this.freshness(p) === "stale" && !(p.retryAt !== undefined && p.retryAt > this.now());
  }

  /** Drop the page under `key`, from memory and (onDrop) from disk. */
  drop(key: string): void {
    if (this.remove(key)) this.o.onDrop?.(key);
  }

  private remove(key: string): boolean {
    const p = this.pages.get(key);
    if (!p) return false;
    this.pages.delete(key);
    this.bytes -= p.bytes;
    return true;
  }

  /**
   * Drop expired pages, then non-pinned stale, non-pinned fresh, pinned stale, and pinned fresh ones while over a
   * bound. With `keepExpired`, expired pages are treated like stale ones (kept unless needed to fit the bounds).
   */
  evict(opts?: { keepExpired?: boolean }): void {
    const keepExpired = opts?.keepExpired === true;
    const entries = [...this.pages].map(([k, p]) => {
      const f = this.freshness(p);
      const eff: Freshness = keepExpired && f === "expired" ? "stale" : f;
      return [k, { bytes: p.bytes, freshness: eff, pinned: this.o.isPinned?.(k) ?? false }] as [
        string,
        { bytes: number; freshness: Freshness; pinned: boolean },
      ];
    });
    for (const k of evictKeys(entries, this.bytes, this.pages.size, this.o)) this.drop(k);
  }

  stats(): { pages: number; bytes: number; stale: number } {
    let stale = 0;
    for (const p of this.pages.values()) if (this.freshness(p) !== "fresh") stale++;
    return { pages: this.pages.size, bytes: this.bytes, stale };
  }
}

/** Background re-renders waiting for a turn: each key once, bounded. */
export class RevalidateQueue {
  private readonly normal = new Set<string>();
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  get size(): number {
    return this.normal.size;
  }

  /** Queue `key`; false when the queue is full (it is tried again at a later request). */
  add(key: string): boolean {
    if (this.normal.has(key)) return true;
    if (this.size >= this.max) return false;
    this.normal.add(key);
    return true;
  }

  /** The next key to re-render, or undefined. */
  next(): string | undefined {
    for (const k of this.normal) {
      this.normal.delete(k);
      return k;
    }
    return undefined;
  }
}
