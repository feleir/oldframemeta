import assert from "node:assert/strict";
import test from "node:test";
import { isPartialMonth, rangeSoFar, soFarLabel } from "../partial-month";

test("range labels name the partial month", () => {
  assert.equal(rangeSoFar("Sep–Nov 2026", "2026-09", "2026-11", "2026-11"), "Sep–Nov 2026 (Nov so far)");
  assert.equal(rangeSoFar("Nov 2026", "2026-11", "2026-11", "2026-11"), "Nov 2026 (so far)");
  assert.equal(rangeSoFar("Aug–Oct 2026", "2026-08", "2026-10", "2026-11"), "Aug–Oct 2026");
  assert.equal(rangeSoFar("Aug–Oct 2026", "2026-08", "2026-10", null), "Aug–Oct 2026");
});

test("a month the data was loaded in is still under way", () => {
  assert.equal(isPartialMonth("2026-11", "2026-11-14", "2026-11-16"), true);
  // Loaded after the month ended: whole, even when its last events are a few days before the end.
  assert.equal(isPartialMonth("2026-10", "2026-10-27", "2026-11-16"), false);
  // Loaded on its last day: still partial (results arrive late).
  assert.equal(isPartialMonth("2026-10", "2026-10-30", "2026-10-30"), true);
  assert.equal(isPartialMonth("2026-10", "2026-10-31", "2026-10-31"), false);
});

test("without a load date, the newest event decides", () => {
  assert.equal(isPartialMonth("2026-11", "2026-11-10", null), true);
  assert.equal(isPartialMonth("2026-02", "2026-02-26", null), false); // 28 days, 2 short
  assert.equal(isPartialMonth("2026-11", null, null), false);
  assert.equal(isPartialMonth("bad", null, null), false);
});

test("the so-far label", () => {
  assert.equal(soFarLabel("2026-11", "2026-11"), "Nov (so far)");
  assert.equal(soFarLabel("2026-10", "2026-11"), null);
  assert.equal(soFarLabel("2026-11", null), null);
});
