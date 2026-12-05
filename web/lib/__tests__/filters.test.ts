// URL filters: defaults, clamping of bad values and the round trip to a query string.
import test from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  describeFilters,
  FILTER_KEYS,
  filterParamsOf,
  filtersQuery,
  filtersToParams,
  monthLabel,
  monthsBetween,
  pageFiltersOf,
  paramsToFilters,
  parseFilters,
  parseRange,
} from "../filters";

const FIRST = "2025-11";
const LAST = "2026-10";

test("addMonths and monthsBetween cross year boundaries", () => {
  assert.equal(addMonths("2025-12", 1), "2026-01");
  assert.equal(addMonths("2026-01", -1), "2025-12");
  assert.equal(addMonths("2026-03", -15), "2024-12");
  assert.deepEqual(monthsBetween("2025-12", "2026-02"), ["2025-12", "2026-01", "2026-02"]);
  assert.deepEqual(monthsBetween("2026-02", "2025-12"), []);
  assert.equal(monthLabel("2026-01"), "Jan 2026");
});

test("defaults: the last three months of data, everything else off", () => {
  assert.deepEqual(parseFilters({}, FIRST, LAST), {
    from: "2026-08",
    to: "2026-10",
    minPlayers: 0,
    platform: "all",
    top8: false,
    country: null,
    rules: null,
    format: "premodern",
    currency: "eur",
    clampedFrom: null,
  });
  assert.equal(parseFilters({ from: "2010-01" }, FIRST, LAST).clampedFrom, "2010-01"); // the range starts at FIRST, and the page says so
  assert.equal(parseFilters({ from: FIRST }, FIRST, LAST).clampedFrom, null);
  assert.equal(parseFilters({}, FIRST, LAST, "oldschool").from, "2025-11"); // Old School defaults to 12 months
  // less data than the default window: start at the first month
  assert.equal(parseFilters({}, "2026-09", LAST).from, "2026-09");
});

test("bad months fall back to the defaults, out-of-range months are clamped, reversed ranges are swapped", () => {
  assert.equal(parseFilters({ from: "2026-99" }, FIRST, LAST).from, "2026-08");
  assert.equal(parseFilters({ from: "zzz", to: "2026-1" }, FIRST, LAST).to, LAST);
  assert.equal(parseFilters({ from: "2020-01" }, FIRST, LAST).from, FIRST);
  assert.equal(parseFilters({ to: "2030-01" }, FIRST, LAST).to, LAST);
  const f = parseFilters({ from: "2026-06", to: "2026-02" }, FIRST, LAST);
  assert.deepEqual([f.from, f.to], ["2026-02", "2026-06"]);
});

test("numbers and enums are clamped", () => {
  assert.equal(parseFilters({ minPlayers: "-1" }, FIRST, LAST).minPlayers, 0);
  assert.equal(parseFilters({ minPlayers: "abc" }, FIRST, LAST).minPlayers, 0);
  assert.equal(parseFilters({ minPlayers: "32" }, FIRST, LAST).minPlayers, 32);
  assert.equal(parseFilters({ minPlayers: "999999" }, FIRST, LAST).minPlayers, 10000);
  assert.equal(parseFilters({ platform: "zzz" }, FIRST, LAST).platform, "all");
  assert.equal(parseFilters({ platform: "mtgo" }, FIRST, LAST).platform, "mtgo");
  assert.equal(parseFilters({ top8: "1" }, FIRST, LAST).top8, true);
  assert.equal(parseFilters({ top8: "yes" }, FIRST, LAST).top8, false);
  assert.equal(parseFilters({ rules: "zzz" }, FIRST, LAST).rules, null);
  assert.equal(parseFilters({ rules: "xpoint" }, FIRST, LAST).rules, "xpoint");
});

test("strings: region is trimmed and cut at 60 characters, repeated params take the first value", () => {
  assert.equal(parseFilters({ region: "  Brazil " }, FIRST, LAST).country, "Brazil");
  assert.equal(parseFilters({ region: "   " }, FIRST, LAST).country, null);
  assert.equal(parseFilters({ region: "x".repeat(500) }, FIRST, LAST).country?.length, 60);
  assert.equal(parseFilters({ platform: ["paper", "mtgo"], from: ["2026-09", "2026-01"] }, FIRST, LAST).platform, "paper");
  assert.equal(parseFilters({ from: ["2026-09", "2026-01"] }, FIRST, LAST).from, "2026-09");
});

test("parseRange accepts YYYY-MM..YYYY-MM only, clamped and ordered", () => {
  assert.equal(parseRange(undefined, FIRST, LAST), null);
  assert.equal(parseRange("2026-01", FIRST, LAST), null);
  assert.equal(parseRange("2026-01..2026-99", FIRST, LAST), null);
  assert.deepEqual(parseRange("2026-01..2026-03", FIRST, LAST), ["2026-01", "2026-03"]);
  assert.deepEqual(parseRange("2026-03..2026-01", FIRST, LAST), ["2026-01", "2026-03"]);
  assert.deepEqual(parseRange("2020-01..2030-01", FIRST, LAST), [FIRST, LAST]);
});

test("filtersQuery omits defaults and round-trips through parseFilters", () => {
  const def = parseFilters({}, FIRST, LAST);
  assert.equal(filtersQuery(def), "from=2026-08&to=2026-10");
  const f = parseFilters({ from: "2026-01", minPlayers: "16", platform: "paper", top8: "1", region: "Italy", rules: "ec" }, FIRST, LAST);
  const q = filtersQuery(f, { card: "Fireblast" });
  assert.deepEqual(parseFilters(Object.fromEntries(new URLSearchParams(q)), FIRST, LAST), f);
  assert.ok(q.endsWith("&card=Fireblast"));
});

test("filtersQuery carries the currency only when it is USD", () => {
  const usd = parseFilters({}, FIRST, LAST, "premodern", "usd");
  assert.equal(usd.currency, "usd");
  assert.equal(filtersQuery(usd), "from=2026-08&to=2026-10&cur=usd");
  assert.equal(filtersQuery(parseFilters({}, FIRST, LAST, "oldschool", "eur")), "from=2025-11&to=2026-10&format=oldschool");
  assert.ok(!filtersQuery(parseFilters({}, FIRST, LAST)).includes("cur="));
});

test("describeFilters reads back as a sentence fragment", () => {
  assert.equal(describeFilters(parseFilters({}, FIRST, LAST)), "Aug 2026 – Oct 2026");
  assert.equal(describeFilters(parseFilters({ from: "2026-10" }, FIRST, LAST)), "Oct 2026");
  assert.equal(
    describeFilters(parseFilters({ platform: "mtgo", minPlayers: "32", top8: "1", region: "Italy", rules: "ec" }, FIRST, LAST)),
    "Aug 2026 – Oct 2026 · MTGO · events with 32+ players · top-8 decks only · Italy · Eternal Central events",
  );
});

test("paramsToFilters checks each value; filtersToParams writes them back in FILTER_KEYS order", () => {
  const raw = new URLSearchParams("rules=xpoint&region=%20Spain%20&top8=1&platform=mtgo&minPlayers=32&to=2026-10&from=2026-08");
  const v = paramsToFilters(raw);
  assert.deepEqual(v, { from: "2026-08", to: "2026-10", minPlayers: 32, platform: "mtgo", top8: true, region: "Spain", rules: "xpoint" });
  assert.deepEqual(filtersToParams(v).map(([k]) => k), [...FILTER_KEYS]);
  assert.deepEqual(paramsToFilters({ from: "2026-13", minPlayers: "-4", platform: "moon", top8: "yes", rules: "made-up", region: "  " }), {
    from: undefined,
    to: undefined,
    minPlayers: undefined,
    platform: undefined,
    top8: undefined,
    region: undefined,
    rules: undefined,
  });
  assert.deepEqual(filtersToParams(filterParamsOf(parseFilters({}, FIRST, LAST))), [
    ["from", "2026-08"],
    ["to", "2026-10"],
  ]);
});

test("pageFiltersOf: the filters a page opens with, as parseFilters gives them, and every month for the bar", () => {
  const sp = { from: "2026-03", top8: "1", cur: "usd" };
  const r = { format: "oldschool" as const, currency: "usd" as const, ce: true, first: FIRST, last: LAST, partial: LAST, through: "2026-10-12" };
  const p = pageFiltersOf(sp, r);
  assert.deepEqual(p.f, parseFilters(sp, FIRST, LAST, "oldschool", "usd"));
  assert.deepEqual(p.allMonths, monthsBetween(FIRST, LAST));
  assert.equal(p.allMonths.length, 12);
  assert.deepEqual({ format: p.format, currency: p.currency, ce: p.ce, first: p.first, last: p.last, partial: p.partial, through: p.through }, r);
  // Premodern's default range (3 months) when the URL names none.
  assert.equal(pageFiltersOf({}, { ...r, format: "premodern", currency: "eur", ce: false }).f.from, "2026-08");
});
