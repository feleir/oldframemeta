// How the site's page views were answered over the last 5 minutes, kept in memory for the self-check
// (lib/health.ts, lib/health-rules.ts pageReasons). On 21 Nov 2026 pages answered 500 and 503 "Busy" for over an
// hour, twice, while /api/health stayed 200 (docs/incidents/2026-11-21-site-busy-during-rollout.md): the database
// answered `SELECT 1` at once while visitors' queries hit the statement timeout. These counts see what visitors got.
//
// lib/pageviews.ts records each answered page view (its `pv` lines: assets, the API and prefetches are not views).
// Only counts are kept: the status class, whether a bot asked, and the time an uncached render took. No path, no
// address, no user agent. Pure (the window is a plain object), so the test runner loads it without a server.

/** The window the self-check looks at: the heartbeat's period (lib/heartbeat.ts), so each ping covers its 5 minutes. */
export const WINDOW_MS = 5 * 60_000;
const BUCKET_MS = 10_000;
const BUCKETS = WINDOW_MS / BUCKET_MS;
/** Render times kept per 10 s bucket (3,000 numbers at most): past it, a bucket's median is that of its first ones. */
const RENDERS_PER_BUCKET = 200;

/**
 * ok: 1xx–3xx; client: 4xx; server: 5xx other than 503; busy: 503 (the page cache's "Busy", lib/page-cache.ts
 * refuse); abandoned: the connection closed before the answer was sent in full (the visitor, Cloudflare or Fly's
 * proxy gave up waiting), whatever status was set.
 */
export type AnswerClass = "ok" | "client" | "server" | "busy" | "abandoned";
export type Counts = Record<AnswerClass, number>;

export function answerClass(status: number, abandoned = false): AnswerClass {
  if (abandoned) return "abandoned";
  if (status === 503) return "busy";
  if (status >= 500) return "server";
  if (status >= 400) return "client";
  return "ok";
}

/** One answered page view, as lib/pageviews.ts sees it. */
export interface Answer {
  status: number;
  ms: number; // until the answer was sent, or until the connection closed (abandoned)
  abandoned?: boolean; // closed without `finish`
  cache: string; // x-page-cache: hit, stale, miss, revalidate, or "-" (not through the cache: a session, a refusal, PAGE_CACHE=0)
  bot: boolean;
  own: boolean; // the site asking itself (the warm-up, a background re-render): never counted
}

interface Bucket {
  slot: number; // floor(time / BUCKET_MS)
  people: Counts;
  bots: Counts;
  renders: number[]; // people's uncached render times, ms
}

export interface PageWindow {
  buckets: Bucket[];
}

const zero = (): Counts => ({ ok: 0, client: 0, server: 0, busy: 0, abandoned: 0 });

export function newWindow(): PageWindow {
  return { buckets: Array.from({ length: BUCKETS }, () => ({ slot: -1, people: zero(), bots: zero(), renders: [] })) };
}

/**
 * Whether an answer's time is a render's: not from the cache (hit, stale), and a page (2xx/3xx) or a render given up
 * on (abandoned, with the time the visitor waited). Not 4xx or 5xx: 503 "Busy", 429, 400 and many 500s (a query
 * refused by the gate) are answered at once and would pull the median down exactly when renders are slow; the error
 * share counts those.
 */
export function isRender(a: Pick<Answer, "status" | "cache" | "abandoned">): boolean {
  if (a.cache !== "miss" && a.cache !== "-") return false;
  const c = answerClass(a.status, a.abandoned);
  return c === "ok" || c === "abandoned";
}

/** Count one answer at `now` (ms). The site's own requests are left out. */
export function record(w: PageWindow, a: Answer, now: number): void {
  if (a.own) return;
  const slot = Math.floor(now / BUCKET_MS);
  const b = w.buckets[slot % BUCKETS];
  if (b.slot !== slot) {
    b.slot = slot;
    b.people = zero();
    b.bots = zero();
    b.renders = [];
  }
  (a.bot ? b.bots : b.people)[answerClass(a.status, a.abandoned)]++;
  if (!a.bot && isRender(a) && b.renders.length < RENDERS_PER_BUCKET) b.renders.push(a.ms);
}

export interface PageStats {
  people: Counts;
  bots: Counts; // shown, not judged: crawlers are refused with 503 by design while queries wait (lib/page-cache.ts)
  views: number; // people's page views answered
  errorShare: number | null; // people's 5xx (503 included) and abandoned answers over their views; null without views
  renders: number; // people's uncached renders with a time kept
  medianRenderMs: number | null; // null without renders
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The counts of the last WINDOW_MS before `now`. */
export function pageStats(w: PageWindow, now: number): PageStats {
  const slot = Math.floor(now / BUCKET_MS);
  const people = zero();
  const bots = zero();
  const renders: number[] = [];
  for (const b of w.buckets) {
    if (b.slot < 0 || b.slot > slot || b.slot <= slot - BUCKETS) continue;
    for (const k of Object.keys(people) as AnswerClass[]) {
      people[k] += b.people[k];
      bots[k] += b.bots[k];
    }
    renders.push(...b.renders);
  }
  const views = people.ok + people.client + people.server + people.busy + people.abandoned;
  return {
    people,
    bots,
    views,
    errorShare: views ? (people.server + people.busy + people.abandoned) / views : null,
    renders: renders.length,
    medianRenderMs: median(renders),
  };
}
