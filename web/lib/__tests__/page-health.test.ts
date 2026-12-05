import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, pageHealthDetail, pageHealthJson, pageLimits, pageReasons, probeFailure, probeNow, within, type Facts, type PageLimits } from "../health-rules";
import { answerClass, isRender, median, newWindow, pageStats, record, WINDOW_MS, type Answer, type PageWindow } from "../page-health";
import { ownAnswer } from "../pageviews";

const T0 = Date.UTC(2026, 10, 21, 9, 0, 0);
const LIMITS: PageLimits = { minViews: 20, maxErrorShare: 0.1, minRenders: 5, maxMedianRenderMs: 4000, maxQueryMs: 3000 };
const view = (status: number, o: Partial<Answer> = {}): Answer => ({ status, ms: 50, cache: "hit", bot: false, own: false, ...o });
function fill(w: PageWindow, n: number, a: Answer, at = T0) {
  for (let i = 0; i < n; i++) record(w, a, at);
}
const NONE = { ok: 0, client: 0, server: 0, busy: 0, abandoned: 0 };

test("answers are classed 2xx/3xx, 4xx, 5xx, 503 Busy, and abandoned whatever the status", () => {
  assert.deepEqual([200, 204, 302, 304, 404, 429, 500, 502, 503, 504].map((s) => answerClass(s)), ["ok", "ok", "ok", "ok", "client", "client", "server", "server", "busy", "server"]);
  assert.equal(answerClass(200, true), "abandoned");
  assert.equal(answerClass(503, true), "abandoned");
});

test("the window counts the last 5 minutes and forgets older answers", () => {
  const w = newWindow();
  fill(w, 3, view(200), T0);
  fill(w, 2, view(500), T0 + 60_000);
  assert.deepEqual(pageStats(w, T0 + 60_000).people, { ...NONE, ok: 3, server: 2 });
  assert.equal(pageStats(w, T0 + 60_000).errorShare, 0.4);
  // Five minutes on, the first answers are gone; the later ones a minute after that.
  assert.deepEqual(pageStats(w, T0 + WINDOW_MS + 10_000).people, { ...NONE, server: 2 });
  assert.equal(pageStats(w, T0 + WINDOW_MS + 70_000).views, 0);
  assert.equal(pageStats(w, T0 + WINDOW_MS + 70_000).errorShare, null);
  // A bucket reused after the ring came round starts empty.
  record(w, view(404), T0 + WINDOW_MS);
  assert.deepEqual(pageStats(w, T0 + WINDOW_MS).people, { ...NONE, client: 1, server: 2 });
});

test("the site's own requests are not counted; bots are counted apart and not judged", () => {
  const w = newWindow();
  fill(w, 30, view(503, { own: true, cache: "revalidate" }));
  fill(w, 30, view(503, { bot: true, cache: "-" }));
  fill(w, 25, view(200));
  const s = pageStats(w, T0);
  assert.equal(s.views, 25);
  assert.equal(s.bots.busy, 30);
  assert.equal(s.errorShare, 0);
  assert.deepEqual(pageReasons(s, null, LIMITS), { reasons: [], verdict: "ok" });
});

test("own answers: the cache's verified re-render, or anything from this machine (the warm-up)", () => {
  assert.equal(ownAnswer("revalidate", "172.19.0.2"), true);
  assert.equal(ownAnswer("miss", "127.0.0.1"), true);
  assert.equal(ownAnswer("-", "::ffff:127.0.0.1"), true);
  assert.equal(ownAnswer("miss", "172.19.0.2"), false);
  assert.equal(ownAnswer("hit", undefined), false);
});

test("render times: uncached 2xx/3xx and abandoned answers, not hits, stale copies or errors", () => {
  assert.equal(isRender({ status: 200, cache: "miss" }), true);
  assert.equal(isRender({ status: 200, cache: "-" }), true); // a session view, or PAGE_CACHE=0
  assert.equal(isRender({ status: 307, cache: "miss" }), true);
  assert.equal(isRender({ status: 200, cache: "miss", abandoned: true }), true); // the time someone waited
  assert.equal(isRender({ status: 200, cache: "hit" }), false);
  assert.equal(isRender({ status: 200, cache: "stale" }), false);
  assert.equal(isRender({ status: 500, cache: "miss" }), false); // often a query refused at once by the gate
  assert.equal(isRender({ status: 503, cache: "-" }), false); // "Busy", answered at once
  assert.equal(isRender({ status: 429, cache: "-" }), false);
  const w = newWindow();
  fill(w, 4, view(200, { cache: "miss", ms: 8000 }));
  fill(w, 10, view(200, { cache: "hit", ms: 9000 }));
  fill(w, 10, view(503, { cache: "-", ms: 1 }));
  fill(w, 10, view(500, { cache: "miss", ms: 2 }));
  fill(w, 5, view(200, { cache: "miss", ms: 6000, bot: true }));
  const s = pageStats(w, T0);
  assert.equal(s.renders, 4);
  assert.equal(s.medianRenderMs, 8000);
});

test("abandoned answers count as failures and their waiting time is in the median", () => {
  const w = newWindow();
  fill(w, 17, view(200));
  fill(w, 3, view(200, { cache: "miss", ms: 15_000, abandoned: true }));
  const s = pageStats(w, T0);
  assert.deepEqual(s.people, { ...NONE, ok: 17, abandoned: 3 });
  assert.equal(s.errorShare, 0.15);
  assert.equal(s.renders, 3);
  const r = pageReasons(s, null, LIMITS);
  assert.equal(r.verdict, "unhealthy");
  assert.match(r.reasons[0], /15% of page views in the last 5 minutes answered 5xx or were given up on \(limit 10%\)/);
  fill(w, 2, view(200, { cache: "miss", ms: 300 }));
  assert.equal(pageStats(w, T0).medianRenderMs, 15_000); // 3 of 5 renders waited 15 s
});

test("median", () => {
  assert.equal(median([]), null);
  assert.equal(median([5]), 5);
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([1, 2, 3, 10]), 2.5);
});

test("few views are not judged, however many failed", () => {
  const w = newWindow();
  fill(w, 19, view(500, { cache: "-" }));
  const s = pageStats(w, T0);
  assert.equal(s.errorShare, 1);
  assert.deepEqual(pageReasons(s, null, LIMITS), { reasons: [], verdict: "too few views" });
  record(w, view(500, { cache: "-" }), T0);
  const r = pageReasons(pageStats(w, T0), null, LIMITS);
  assert.equal(r.verdict, "unhealthy");
  assert.match(r.reasons[0], /^100% of page views/);
});

test("the error share counts 5xx and 503 Busy, and exactly at the limit is healthy", () => {
  const w = newWindow();
  fill(w, 18, view(200));
  fill(w, 1, view(500));
  fill(w, 1, view(503, { cache: "-" }));
  assert.equal(pageStats(w, T0).errorShare, 0.1);
  assert.deepEqual(pageReasons(pageStats(w, T0), null, LIMITS).reasons, []);
  record(w, view(503, { cache: "-" }), T0);
  assert.match(pageReasons(pageStats(w, T0), null, LIMITS).reasons[0], /^14% of page views/);
  // 4xx (a crawler's 404s) is never an error of the site.
  const n = newWindow();
  fill(n, 50, view(404));
  assert.deepEqual(pageReasons(pageStats(n, T0), null, LIMITS), { reasons: [], verdict: "ok" });
});

test("slow uncached renders fail on their median, once there are enough of them", () => {
  const w = newWindow();
  fill(w, 4, view(200, { cache: "miss", ms: 9000 }));
  assert.deepEqual(pageReasons(pageStats(w, T0), null, LIMITS).reasons, []); // four renders: not judged
  record(w, view(200, { cache: "miss", ms: 300 }), T0);
  const r = pageReasons(pageStats(w, T0), null, LIMITS);
  assert.equal(r.verdict, "unhealthy"); // judged even with few views: four of five people waited 9 s
  assert.deepEqual(r.reasons, ["uncached pages are slow: their median render in the last 5 minutes is over 4 s"]);
  fill(w, 6, view(200, { cache: "miss", ms: 300 }));
  assert.deepEqual(pageReasons(pageStats(w, T0), null, LIMITS).reasons, []); // most renders fast: a few slow pages
});

test("all cached: no renders to judge, healthy", () => {
  const w = newWindow();
  fill(w, 100, view(200, { cache: "hit", ms: 2 }));
  fill(w, 20, view(200, { cache: "stale", ms: 3 }));
  const s = pageStats(w, T0);
  assert.equal(s.renders, 0);
  assert.equal(s.medianRenderMs, null);
  assert.deepEqual(pageReasons(s, null, LIMITS), { reasons: [], verdict: "ok" });
});

test("warm-up only (a fresh start, nobody yet): nothing counted, too few views", () => {
  const w = newWindow();
  fill(w, 40, view(200, { cache: "revalidate", ms: 12_000, own: true }));
  fill(w, 40, view(200, { cache: "miss", ms: 12_000, own: true }));
  fill(w, 5, view(200, { cache: "miss", ms: 300_000, own: true, abandoned: true })); // the warm-up giving up
  const s = pageStats(w, T0);
  assert.equal(s.views, 0);
  assert.equal(s.renders, 0);
  assert.deepEqual(pageReasons(s, null, LIMITS), { reasons: [], verdict: "too few views" });
});

test("the timed query: slow and failed fail the check, pending and ok do not; no error text gets through", () => {
  assert.deepEqual(pageReasons(null, { status: "ok", ms: 12 }, LIMITS), { reasons: [], verdict: null });
  assert.deepEqual(pageReasons(null, { status: "pending", ms: null }, LIMITS).reasons, []);
  assert.deepEqual(pageReasons(null, { status: "slow", ms: 4200 }, LIMITS).reasons, ["the timed query (home page totals) is slow (limit 3000 ms)"]);
  assert.deepEqual(pageReasons(null, { status: "failed", ms: null, error: "query_error", sqlstate: "42P01" }, LIMITS).reasons, [
    "the timed query (home page totals) failed: query_error (SQLSTATE 42P01)",
  ]);
});

test("probe errors map to a fixed vocabulary with only a well-formed SQLSTATE", () => {
  const err = (code: unknown, message = 'no such table: "agg_events" at /secret/path') => Object.assign(new Error(message), { code });
  assert.deepEqual(probeFailure("query", err("57014", "probe exceeded 6000 ms")), { status: "slow", ms: null, error: "timeout", sqlstate: "57014" });
  assert.deepEqual(probeFailure("query", err("ERR_SQLITE_ERROR")), { status: "failed", ms: null, error: "query_error" });
  assert.deepEqual(probeFailure("query", err("SQLITE_BUSY")), { status: "failed", ms: null, error: "query_error" });
  assert.deepEqual(probeFailure("query", err("SQLITE_CORRUPT")), { status: "failed", ms: null, error: "query_error" });
  assert.deepEqual(probeFailure("query", err("SQLITE_ERROR")), { status: "failed", ms: null, error: "query_error" });
  assert.deepEqual(probeFailure("connect", err("ENOENT")), { status: "failed", ms: null, error: "connect_failed" });
  assert.deepEqual(probeFailure("query", err("42P01")), { status: "failed", ms: null, error: "query_error", sqlstate: "42P01" });
  assert.deepEqual(probeFailure("connect", err("28P01")), { status: "failed", ms: null, error: "connect_failed", sqlstate: "28P01" });
  assert.deepEqual(probeFailure("query", err("x'; DROP")), { status: "failed", ms: null, error: "query_error" });
  assert.deepEqual(probeFailure("query", null), { status: "failed", ms: null, error: "query_error" });
  for (const q of [probeFailure("query", err("ERR_SQLITE_ERROR")), probeFailure("connect", err("ENOENT"))]) {
    const text = pageReasons(null, q, LIMITS).reasons.join() + pageHealthDetail({ db: true, dataDaysOld: 1, memoryAvailable: null, dbShare: null, query: q }, LIMITS);
    assert.doesNotMatch(text, /no such table|secret|agg_events/);
  }
});

test("the self-check reads the probe's last result, and calls a run over the limit slow", () => {
  assert.deepEqual(probeNow({ last: null, runningSince: null }, T0, 3000), { status: "pending", ms: null });
  assert.deepEqual(probeNow({ last: null, runningSince: T0 - 1000 }, T0, 3000), { status: "pending", ms: null });
  assert.deepEqual(probeNow({ last: { status: "ok", ms: 9 }, runningSince: T0 - 1000 }, T0, 3000), { status: "ok", ms: 9 });
  assert.deepEqual(probeNow({ last: { status: "ok", ms: 9 }, runningSince: T0 - 3001 }, T0, 3000), { status: "slow", ms: null });
});

test("within: the value, or the fallback when it is late or fails", async () => {
  assert.equal(await within(Promise.resolve(1), 50, 0), 1);
  assert.equal(await within(Promise.reject(new Error("x")), 50, 0), 0);
  const t = Date.now();
  assert.equal(await within(new Promise<number>(() => {}), 30, -1), -1);
  assert.ok(Date.now() - t < 1000);
});

test("evaluate adds the page reasons only when the limits have them", () => {
  const w = newWindow();
  fill(w, 30, view(503, { cache: "-" }));
  const facts: Facts = { db: true, dataDaysOld: 1, memoryAvailable: 0.5, dbShare: 0.2, pages: pageStats(w, T0), query: { status: "slow", ms: 5000 } };
  const base = { staleDays: 14, eventStaleDays: {}, minMemoryAvailable: 0.15, maxDbShare: 0.7 };
  assert.equal(evaluate(facts, { ...base, pages: LIMITS }).length, 2);
  assert.deepEqual(evaluate(facts, base), []);
  assert.deepEqual(evaluate({ ...facts, db: false }, { ...base, pages: LIMITS }), ["database unreachable"]);
});

test("the public JSON has the verdict, the share and the query's status; the detail has the counts", () => {
  const w = newWindow();
  fill(w, 18, view(200));
  fill(w, 2, view(503, { cache: "-" }));
  fill(w, 5, view(200, { cache: "miss", ms: 700 }));
  record(w, view(200, { bot: true }), T0);
  const facts: Facts = { db: true, dataDaysOld: 1, memoryAvailable: null, dbShare: null, pages: pageStats(w, T0), query: { status: "ok", ms: 14 } };
  assert.deepEqual(pageHealthJson(facts, LIMITS), { pages: { verdict: "ok", error_share: 0.08 }, timed_query: { status: "ok" } });
  assert.equal(
    pageHealthDetail(facts, LIMITS),
    "pages 5m: people views=25 ok=23 4xx=0 5xx=0 503=2 abandoned=0 share=8.0% (limit 10%, judged from 20 views); renders=5 median=700ms (limit 4000ms, judged from 5); bots ok=1 4xx=0 5xx=0 503=0 abandoned=0; timed query: ok 14ms (limit 3000ms)",
  );
  const none: Facts = { db: true, dataDaysOld: 1, memoryAvailable: null, dbShare: null };
  assert.deepEqual(pageHealthJson(none, LIMITS), { pages: null, timed_query: null });
  assert.equal(pageHealthDetail(none, LIMITS), "pages: not counted; timed query: not run");
});

test("the limits default and follow the environment (positive numbers only)", () => {
  assert.deepEqual(pageLimits({}), LIMITS);
  assert.deepEqual(pageLimits({ HEALTH_MIN_VIEWS: "50", HEALTH_MAX_ERROR_SHARE: "0.05", HEALTH_MAX_RENDER_MS: "6000", HEALTH_MIN_RENDERS: "10", HEALTH_MAX_QUERY_MS: "2000" }), {
    minViews: 50,
    maxErrorShare: 0.05,
    minRenders: 10,
    maxMedianRenderMs: 6000,
    maxQueryMs: 2000,
  });
  assert.deepEqual(pageLimits({ HEALTH_MIN_VIEWS: "0", HEALTH_MAX_ERROR_SHARE: "x", HEALTH_MAX_QUERY_MS: "-1", HEALTH_MAX_RENDER_MS: "" }), LIMITS);
});
