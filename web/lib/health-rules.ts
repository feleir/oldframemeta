// The self-check's thresholds and verdict (lib/health.ts gathers the facts). Pure, so the test
// runner can load it without SQLite or Next.js.
import type { PageStats } from "./page-health";

// The refresh cadence (scripts/refresh.sh, default 7 days): read here only; the footer's stale banner uses LIMITS.staleDays.
const REFRESH_EVERY_DAYS = Number(process.env.REFRESH_EVERY_DAYS) || 7;

export interface Limits {
  staleDays: number;
  eventStaleDays: Record<string, number>;
  eventStaleExempt?: string[]; // "format/source"
  minMemoryAvailable: number;
  maxDbShare: number;
  pages?: PageLimits; // absent: the page answers and the timed query are not judged
}

/**
 * What visitors got over the last 5 minutes (lib/page-health.ts) and how long the timed query took (lib/health.ts).
 * Each is env-overridable; the defaults:
 * - minViews 20 (HEALTH_MIN_VIEWS): people's page views needed before the error share is judged, so a quiet night's
 *   one failed view out of three does not alert. 20 in 5 minutes is a few a minute.
 * - maxErrorShare 0.1 (HEALTH_MAX_ERROR_SHARE): the share of those views answered 5xx (503 "Busy" included) or
 *   abandoned (the connection closed before the answer was sent: someone gave up waiting). On a normal day it is
 *   about 0: the page cache keeps only clean answers and serves them to everyone. One broken URL among many stays
 *   under 10%; a starved database (21 Nov: most uncached pages 500 or 503) does not.
 * - minRenders 5 (HEALTH_MIN_RENDERS) and maxMedianRenderMs 4000 (HEALTH_MAX_RENDER_MS): the median of people's
 *   uncached renders that gave a page (2xx/3xx) or were abandoned (the time waited), from cache misses and session
 *   views; not hits, stale copies or errors, which are mostly instant refusals. They take about a second or less
 *   normally; on 21 Nov the same queries took 5 to 17 s. A median, so one slow archetype page does not alert, and a
 *   few renders are needed, so a window that was nearly all cache hits is not judged.
 * - maxQueryMs 3000 (HEALTH_MAX_QUERY_MS): the timed query (the home page totals over the default range, from the
 *   summary table agg_events, once a minute in the background) takes milliseconds. Over 3 s the machine is short of
 *   CPU or memory, as on 21 Nov, when queries ran 5 to 15 times slower than usual. The probe timeout stops it at twice that.
 */
export interface PageLimits {
  minViews: number;
  maxErrorShare: number;
  minRenders: number;
  maxMedianRenderMs: number;
  maxQueryMs: number;
}

/** The page limits from the environment (positive numbers only; anything else keeps the default). */
export function pageLimits(env: Record<string, string | undefined> = process.env): PageLimits {
  const n = (k: string, d: number) => {
    const v = Number(env[k]);
    return env[k] !== undefined && env[k] !== "" && Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    minViews: n("HEALTH_MIN_VIEWS", 20),
    maxErrorShare: n("HEALTH_MAX_ERROR_SHARE", 0.1),
    minRenders: n("HEALTH_MIN_RENDERS", 5),
    maxMedianRenderMs: n("HEALTH_MAX_RENDER_MS", 4000),
    maxQueryMs: n("HEALTH_MAX_QUERY_MS", 3000),
  };
}

export const LIMITS: Limits = {
  staleDays: 2 * REFRESH_EVERY_DAYS,
  // The newest event per format and source. sync_info.synced_at moves with the daily price run, so
  // it stays fresh while deck scraping is stuck; the newest event date does not. Results are
  // uploaded up to a week late and decks are scraped every REFRESH_EVERY_DAYS days, so Premodern
  // (dozens of events a week) allows two refresh periods plus that week; Old School (a handful of
  // events a month) allows two months.
  eventStaleDays: { premodern: 2 * REFRESH_EVERY_DAYS + 7, oldschool: 60 },
  // Sources too sparse for a freshness limit: TopDeck.gg's Old School events (a few a year, scraper/ostopdeck.py).
  eventStaleExempt: ["oldschool/topdeck"],
  minMemoryAvailable: 0.15, // share of the machine's memory
  maxDbShare: 0.7, // database size over volume size
  pages: pageLimits(),
};

/** The newest event of one source in one format (`events.date`, MAX per source). */
export interface NewestEvent {
  format: string; // premodern / oldschool
  source: string; // tcdecks / mtgtop8
  date: string; // YYYY-MM-DD
  daysOld: number;
}

export interface Facts {
  db: boolean;
  dataDaysOld: number | null; // null before the first load
  memoryAvailable: number | null; // 0..1, null when /proc/meminfo is unreadable (not Linux)
  dbShare: number | null; // 0..1 of the volume, null when the size query is not allowed
  newestEvents?: NewestEvent[] | null; // null/absent when unknown
  pages?: PageStats | null; // the last 5 minutes' page answers; null/absent when not counted (PAGEVIEW_LOG=0)
  query?: TimedQuery | null; // null/absent when not run
}

/** Why the timed query failed, from a fixed list: never a driver's or SQLite's own text (that goes to the log only). */
export type ProbeError = "timeout" | "connect_failed" | "query_error";

/**
 * The timed query's last result (lib/health.ts runs it in the background, once a minute): ok or slow with its time;
 * slow with ms null when the timeout stopped it (error "timeout") or while a run has been going for longer than the
 * limit; failed with a ProbeError (and any 5-character error code if present); pending before the first run ends.
 */
export interface TimedQuery {
  status: "ok" | "slow" | "failed" | "pending";
  ms: number | null;
  error?: ProbeError;
  sqlstate?: string;
}

/**
 * A failed probe in the fixed vocabulary: timeout code 57014 is a timeout; an error while opening/connecting is
 * connect_failed; anything else query_error. A 5-character code is kept only when well-formed (five digits or
 * capitals), so no message text gets through.
 */
export function probeFailure(stage: "connect" | "query", err: unknown): TimedQuery {
  const raw = (err as { code?: unknown } | null)?.code;
  const sqlstate = typeof raw === "string" && /^[0-9A-Z]{5}$/.test(raw) ? raw : undefined;
  if (sqlstate === "57014") return { status: "slow", ms: null, error: "timeout", sqlstate };
  return { status: "failed", ms: null, error: stage === "connect" ? "connect_failed" : "query_error", ...(sqlstate ? { sqlstate } : {}) };
}

/** What the self-check reports from the probe's state: the last result, or slow while a run is over the limit. */
export function probeNow(s: { last: TimedQuery | null; runningSince: number | null }, now: number, limitMs: number): TimedQuery {
  if (s.runningSince !== null && now - s.runningSince > limitMs) return { status: "slow", ms: null };
  return s.last ?? { status: "pending", ms: null };
}

/** `p`, or `fallback` when it has not settled (or failed) within `ms`: keeps the self-check under Fly's 5 s check. */
export async function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([p.catch(() => fallback), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** ok; too few views to judge the error share (the render median is still judged); or unhealthy. */
export type PageVerdict = "ok" | "too few views" | "unhealthy";

/**
 * The reasons the page answers and the timed query make the site unhealthy, and the page answers' verdict (null:
 * not counted). The reasons are public (/api/health): shares and limits only, no counts or times (pageHealthDetail
 * has those, for the heartbeat's body and the log).
 */
export function pageReasons(
  p: PageStats | null | undefined,
  q: TimedQuery | null | undefined,
  limits: PageLimits,
): { reasons: string[]; verdict: PageVerdict | null } {
  const reasons: string[] = [];
  let verdict: PageVerdict | null = null;
  if (p) {
    if (p.views >= limits.minViews && p.errorShare !== null && p.errorShare > limits.maxErrorShare) {
      reasons.push(
        `${Math.round(p.errorShare * 100)}% of page views in the last 5 minutes answered 5xx or were given up on (limit ${Math.round(limits.maxErrorShare * 100)}%)`,
      );
    }
    if (p.renders >= limits.minRenders && p.medianRenderMs !== null && p.medianRenderMs > limits.maxMedianRenderMs) {
      reasons.push(`uncached pages are slow: their median render in the last 5 minutes is over ${limits.maxMedianRenderMs / 1000} s`);
    }
    verdict = reasons.length ? "unhealthy" : p.views < limits.minViews ? "too few views" : "ok";
  }
  if (q?.status === "slow") {
    reasons.push(`the timed query (home page totals) is slow (limit ${limits.maxQueryMs} ms)`);
  } else if (q?.status === "failed") {
    reasons.push(`the timed query (home page totals) failed: ${q.error ?? "query_error"}${q.sqlstate ? ` (SQLSTATE ${q.sqlstate})` : ""}`);
  }
  return { reasons, verdict };
}

/** /api/health's public part: the verdict, the error share and the timed query's status. null where not counted or not run. */
export function pageHealthJson(f: Facts, limits: PageLimits | undefined = LIMITS.pages) {
  if (!limits) return { pages: null, timed_query: null };
  const p = f.pages;
  return {
    pages: p ? { verdict: pageReasons(p, null, limits).verdict, error_share: p.errorShare === null ? null : Math.round(p.errorShare * 1000) / 1000 } : null,
    timed_query: f.query ? { status: f.query.status } : null,
  };
}

/**
 * The detail for the heartbeat's body (healthchecks.io keeps it, for the owner) and the server log: counts per class,
 * people and bots, the render median and the timed query's time. Counts and limits only: never a path, address or
 * user agent.
 */
export function pageHealthDetail(f: Facts, limits: PageLimits | undefined = LIMITS.pages): string {
  if (!limits) return "";
  const c = (x: PageStats["people"]) => `ok=${x.ok} 4xx=${x.client} 5xx=${x.server} 503=${x.busy} abandoned=${x.abandoned}`;
  const p = f.pages;
  const pages = p
    ? `pages 5m: people views=${p.views} ${c(p.people)} share=${p.errorShare === null ? "-" : `${(p.errorShare * 100).toFixed(1)}%`}` +
      ` (limit ${limits.maxErrorShare * 100}%, judged from ${limits.minViews} views); renders=${p.renders}` +
      ` median=${p.medianRenderMs === null ? "-" : `${Math.round(p.medianRenderMs)}ms`} (limit ${limits.maxMedianRenderMs}ms, judged from ${limits.minRenders}); bots ${c(p.bots)}`
    : "pages: not counted";
  const q = f.query;
  const query = q
    ? `timed query: ${q.status}${q.ms === null ? "" : ` ${q.ms}ms`}${q.error ? ` ${q.error}` : ""}${q.sqlstate ? ` SQLSTATE ${q.sqlstate}` : ""} (limit ${limits.maxQueryMs}ms)`
    : "timed query: not run";
  return `${pages}; ${query}`;
}

/** The sources whose newest event is older than their format's limit (none for a format without one). */
export function staleSources(events: NewestEvent[] | null | undefined, limits: Limits = LIMITS): NewestEvent[] {
  return (events ?? []).filter((e) => {
    const limit = limits.eventStaleDays[e.format];
    return limit !== undefined && e.daysOld > limit && !(limits.eventStaleExempt ?? []).includes(`${e.format}/${e.source}`);
  });
}

/** The reasons the site is unhealthy; empty means healthy. */
export function evaluate(f: Facts, limits: Limits = LIMITS): string[] {
  const out: string[] = [];
  if (!f.db) return ["database unreachable"];
  if (f.dataDaysOld !== null && f.dataDaysOld > limits.staleDays) {
    out.push(`data last loaded ${f.dataDaysOld} days ago (limit ${limits.staleDays}): the refresh job may have stopped`);
  }
  for (const e of staleSources(f.newestEvents, limits)) {
    out.push(
      `newest ${e.format} event from ${e.source} is ${e.daysOld} days old (${e.date}, limit ${limits.eventStaleDays[e.format]}): deck scraping may be stuck`,
    );
  }
  if (f.memoryAvailable !== null && f.memoryAvailable < limits.minMemoryAvailable) {
    out.push(`memory available ${Math.round(f.memoryAvailable * 100)}% (limit ${limits.minMemoryAvailable * 100}%)`);
  }
  if (f.dbShare !== null && f.dbShare > limits.maxDbShare) {
    out.push(`database uses ${Math.round(f.dbShare * 100)}% of its volume (limit ${limits.maxDbShare * 100}%)`);
  }
  if (limits.pages) out.push(...pageReasons(f.pages, f.query, limits.pages).reasons);
  return out;
}
