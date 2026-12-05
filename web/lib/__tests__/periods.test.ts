// Month, week, quarter and year buckets: Monday weeks, year boundaries, labels, spans and positions.
import test from "node:test";
import assert from "node:assert/strict";
import {
  OLD_SCHOOL_GRANS,
  parseGran,
  parsePeriod,
  periodLabel,
  periodMonths,
  periodOf,
  periodPosition,
  periodShort,
  shortMonth,
  periodSpan,
  periodsBetween,
  periodSql,
  PREMODERN_GRANS,
  quarterOf,
  weekStart,
} from "../periods";

test("parseGran defaults to month", () => {
  assert.equal(parseGran({}), "month");
  assert.equal(parseGran({ gran: "week" }), "week");
  assert.equal(parseGran({ gran: ["week", "month"] }), "week");
  assert.equal(parseGran({ gran: "day" }), "month");
});

test("weekStart is the Monday of the ISO week", () => {
  assert.equal(weekStart("2026-10-26"), "2026-10-26"); // a Monday stays
  assert.equal(weekStart("2026-10-28"), "2026-10-26"); // Wednesday
  assert.equal(weekStart("2026-11-01"), "2026-10-26"); // Sunday belongs to the week before
  assert.equal(weekStart("2026-11-02"), "2026-11-02"); // next Monday
  assert.equal(weekStart("2026-01-01"), "2025-12-29"); // year boundary
  assert.equal(weekStart("2026-10-28T12:00:00"), "2026-10-26"); // only the date part counts
});

test("month buckets cover from..to inclusive, across a year boundary", () => {
  assert.deepEqual(periodsBetween("2025-11", "2026-02", "month"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(periodsBetween("2026-10", "2026-10", "month"), ["2026-10"]);
  assert.deepEqual(periodsBetween("2026-11", "2026-10", "month"), []);
});

test("week buckets start on the Monday of the first month's first week and end in the last month", () => {
  const weeks = periodsBetween("2025-12", "2026-01", "week");
  assert.equal(weeks[0], "2025-12-01"); // 1 Dec 2025 is a Monday
  assert.equal(weeks[weeks.length - 1], "2026-01-26"); // last Monday on or before 31 Jan
  assert.equal(weeks.length, 9);
  for (const w of weeks) assert.equal(new Date(`${w}T00:00:00Z`).getUTCDay(), 1);
  // a month starting mid-week starts from the Monday before it
  assert.equal(periodsBetween("2026-10", "2026-10", "week")[0], "2026-09-28");
});

test("periodOf puts a date in its month or week", () => {
  assert.equal(periodOf("2026-10-28", "month"), "2026-10");
  assert.equal(periodOf("2026-10-28", "week"), "2026-10-26");
  assert.equal(periodOf("2026-01-01", "week"), "2025-12-29");
});

test("labels", () => {
  assert.equal(periodLabel("2026-10", "month"), "Oct 2026");
  assert.equal(periodLabel("2026-10-26", "week"), "Oct 26, 2026");
  assert.equal(periodShort("2026-10", "month"), "Oct");
  assert.equal(shortMonth("2026-10"), "Oct");
  assert.equal(shortMonth("2025-01"), "Jan");
  assert.equal(periodShort("2026-10", "month", true), "Oct ’26");
  assert.equal(periodShort("2026-10-26", "week"), "Oct 26");
});

test("periodPosition is a fractional index inside the bucket, null outside the keys", () => {
  const months = ["2026-09", "2026-10"];
  assert.equal(periodPosition(months, "2026-08-15", "month"), null);
  const mid = periodPosition(months, "2026-10-15", "month")!;
  assert.ok(mid > 0.9 && mid < 1.0);
  const end = periodPosition(months, "2026-10-31", "month")!;
  assert.ok(end > 1.4 && end <= 1.5);
  const weeks = ["2026-10-19", "2026-10-26"];
  assert.equal(periodPosition(weeks, "2026-10-29", "week"), 1); // Thursday = middle of the week
  assert.equal(periodPosition(weeks, "2026-10-26", "week"), 1 - 3 / 7);
  assert.equal(periodPosition(weeks, "2026-11-02", "week"), null);
});

test("periodSql names the bucket of a text date column", () => {
  assert.equal(periodSql("e.date", "month"), "substr(e.date, 1, 7)");
  assert.equal(periodSql("e.date", "week"), "date(e.date, 'weekday 0', '-6 days')");
});

test("parseGran takes the granularities a view offers, default first", () => {
  assert.equal(parseGran({}, OLD_SCHOOL_GRANS), "quarter");
  assert.equal(parseGran({ gran: "year" }, OLD_SCHOOL_GRANS), "year");
  assert.equal(parseGran({ gran: "week" }, OLD_SCHOOL_GRANS), "quarter"); // a Premodern choice is ignored in Old School
  assert.equal(parseGran({ gran: "quarter" }, PREMODERN_GRANS), "month"); // and the other way round
  assert.equal(parseGran({ gran: "quarter" }), "month");
});

test("quarters: keys, the year boundary, buckets and their months", () => {
  assert.equal(quarterOf("2026-01"), "2026-Q1");
  assert.equal(quarterOf("2026-03-31"), "2026-Q1");
  assert.equal(quarterOf("2026-04-01"), "2026-Q2");
  assert.equal(quarterOf("2025-12-31"), "2025-Q4");
  assert.equal(periodOf("2025-12-31", "quarter"), "2025-Q4");
  assert.equal(periodOf("2026-01-01", "quarter"), "2026-Q1");
  assert.deepEqual(periodsBetween("2025-11", "2026-04", "quarter"), ["2025-Q4", "2026-Q1", "2026-Q2"]);
  assert.deepEqual(periodsBetween("2025-10", "2025-12", "quarter"), ["2025-Q4"]);
  assert.deepEqual(periodsBetween("2024-12", "2026-01", "quarter"), ["2024-Q4", "2025-Q1", "2025-Q2", "2025-Q3", "2025-Q4", "2026-Q1"]);
  assert.deepEqual(periodMonths("2025-Q4", "quarter"), ["2025-10", "2025-11", "2025-12"]);
  assert.deepEqual(periodMonths("2026-Q1", "quarter"), ["2026-01", "2026-02", "2026-03"]);
});

test("years: keys, buckets and their months", () => {
  assert.equal(periodOf("2025-12-31", "year"), "2025");
  assert.equal(periodOf("2026-01-01", "year"), "2026");
  assert.deepEqual(periodsBetween("2024-12", "2026-01", "year"), ["2024", "2025", "2026"]);
  assert.equal(periodMonths("2025", "year").length, 12);
  assert.equal(periodMonths("2025", "year")[11], "2025-12");
});

test("parsePeriod accepts a quarter or a year, nothing else", () => {
  assert.deepEqual(parsePeriod("2026-Q3"), { key: "2026-Q3", gran: "quarter" });
  assert.deepEqual(parsePeriod("2026"), { key: "2026", gran: "year" });
  for (const bad of ["2026-Q5", "2026-Q0", "2026-10", "26", "", undefined, null]) assert.equal(parsePeriod(bad), null, String(bad));
});

test("quarter and year labels and spans", () => {
  assert.equal(periodLabel("2026-Q4", "quarter"), "Q4 2026");
  assert.equal(periodLabel("2026", "year"), "2026");
  assert.equal(periodShort("2026-Q4", "quarter"), "Q4");
  assert.equal(periodShort("2026-Q4", "quarter", true), "Q4 ’26");
  assert.equal(periodShort("2026", "year", true), "2026");
  const nb = (s: string) => s.replace(/ /g, " ");
  assert.equal(nb(periodSpan("2025-Q2", "2025-Q4", "quarter")), "Q2–Q4 ’25");
  assert.equal(nb(periodSpan("2022-Q2", "2024-Q1", "quarter")), "Q2 ’22–Q1 ’24");
  assert.equal(nb(periodSpan("2025-Q3", "2025-Q3", "quarter")), "Q3 ’25");
  assert.equal(periodSpan("2022", "2024", "year"), "2022–2024");
  assert.equal(periodSpan("2024", "2024", "year"), "2024");
  assert.ok(periodSpan("2025-Q2", "2025-Q4", "quarter").includes(" ’25")); // never breaks inside "Q4 ’25"
});

test("periodPosition inside quarters and years", () => {
  const qs = ["2025-Q4", "2026-Q1"];
  assert.equal(periodPosition(qs, "2025-09-30", "quarter"), null);
  const start = periodPosition(qs, "2026-01-01", "quarter")!;
  assert.ok(start > 0.5 && start < 0.52, String(start)); // first day of the second quarter
  const end = periodPosition(qs, "2025-12-31", "quarter")!;
  assert.ok(end > 0.48 && end < 0.5, String(end)); // last day of the first
  const mid = periodPosition(["2025", "2026"], "2026-07-02", "year")!;
  assert.ok(Math.abs(mid - 1) < 0.01, String(mid));
});

test("periodSql for quarters and years", () => {
  assert.equal(periodSql("e.date", "year"), "substr(e.date, 1, 4)");
  assert.equal(periodSql("e.date", "quarter"), "substr(e.date, 1, 4) || '-Q' || ((CAST(substr(e.date, 6, 2) AS INTEGER) + 2) / 3)");
});
