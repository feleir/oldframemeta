import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, LIMITS as SITE_LIMITS, staleSources, type Facts, type NewestEvent } from "../health-rules";

const LIMITS = { staleDays: 14, eventStaleDays: { premodern: 21, oldschool: 60 } as Record<string, number>, minMemoryAvailable: 0.15, maxDbShare: 0.7 };
const healthy: Facts = { db: true, dataDaysOld: 3, memoryAvailable: 0.6, dbShare: 0.2 };

test("healthy facts give no reasons", () => {
  assert.deepEqual(evaluate(healthy, LIMITS), []);
});

test("each limit is reported on its own", () => {
  assert.match(evaluate({ ...healthy, dataDaysOld: 15 }, LIMITS)[0], /15 days ago/);
  assert.match(evaluate({ ...healthy, memoryAvailable: 0.1 }, LIMITS)[0], /memory available 10%/);
  assert.match(evaluate({ ...healthy, dbShare: 0.75 }, LIMITS)[0], /75% of its volume/);
  assert.equal(evaluate({ ...healthy, dataDaysOld: 15, memoryAvailable: 0.1, dbShare: 0.9 }, LIMITS).length, 3);
});

test("exactly at a limit is still healthy", () => {
  assert.deepEqual(evaluate({ ...healthy, dataDaysOld: 14, memoryAvailable: 0.15, dbShare: 0.7 }, LIMITS), []);
});

test("an unreachable database is the only reason reported", () => {
  assert.deepEqual(evaluate({ ...healthy, db: false, dataDaysOld: 99 }, LIMITS), ["database unreachable"]);
});

test("unknown facts (not Linux, no permission, no data yet) are not failures", () => {
  assert.deepEqual(evaluate({ db: true, dataDaysOld: null, memoryAvailable: null, dbShare: null }, LIMITS), []);
});

test("a source whose newest event is too old is reported, per format", () => {
  const ev = (format: string, source: string, daysOld: number): NewestEvent => ({ format, source, date: "2026-10-01", daysOld });
  const events = [ev("premodern", "tcdecks", 3), ev("premodern", "mtgtop8", 25), ev("oldschool", "tcdecks", 40)];
  assert.deepEqual(staleSources(events, LIMITS).map((e) => e.source), ["mtgtop8"]);
  const reasons = evaluate({ ...healthy, newestEvents: events }, LIMITS);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /premodern event from mtgtop8 is 25 days old/);
  // Fresh sync_info does not hide it; unknown event dates are not a failure.
  assert.equal(evaluate({ ...healthy, newestEvents: [ev("oldschool", "tcdecks", 61)] }, LIMITS).length, 1);
  // A source exempt from the limit (TopDeck.gg's few Old School events) never makes the site unhealthy.
  assert.equal(evaluate({ ...healthy, newestEvents: [ev("oldschool", "topdeck", 200)] }, { ...LIMITS, eventStaleExempt: ["oldschool/topdeck"] }).length, 0);
  assert.deepEqual(evaluate({ ...healthy, newestEvents: null }, LIMITS), []);
  assert.deepEqual(staleSources([ev("other", "x", 999)], LIMITS), []);
});

test("the site's limits follow REFRESH_EVERY_DAYS (default 7): stale past two refreshes, the footer's banner too", () => {
  const every = Number(process.env.REFRESH_EVERY_DAYS) || 7;
  assert.equal(SITE_LIMITS.staleDays, 2 * every);
  assert.equal(SITE_LIMITS.eventStaleDays.premodern, 2 * every + 7);
});
