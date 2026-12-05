import assert from "node:assert/strict";
import test from "node:test";
import { eventCountries, eventMonths, eventQueryParams, fieldBreakdown, filterEvents, pageOf, parseEventQuery, whereLabel, type EventRow } from "../events";

const ev = (id: number, over: Partial<EventRow> = {}): EventRow => ({
  id,
  name: `Event ${id}`,
  date: "2026-10-01",
  source: "tcdecks",
  players: 20,
  platform: "paper",
  country: "Spain",
  ruleset: null,
  ...over,
});

test("parseEventQuery reads known values and defaults the rest", () => {
  assert.deepEqual(parseEventQuery({}), { platform: "all", size: 0, region: null, month: null, rules: null, leagues: false, page: 1 });
  const q = parseEventQuery({ platform: "mtgo", size: "32", region: " Spain ", month: "2026-10", rules: "xpoint", leagues: "1", page: "3" });
  assert.deepEqual(q, { platform: "mtgo", size: 32, region: "Spain", month: "2026-10", rules: "xpoint", leagues: true, page: 3 });
  const bad = parseEventQuery({ platform: "arena", size: "33", month: "2026-1", rules: "x", page: "-2" });
  assert.equal(bad.platform, "all");
  assert.equal(bad.size, 0);
  assert.equal(bad.month, null);
  assert.equal(bad.rules, null);
  assert.equal(bad.page, 1);
  assert.deepEqual(eventQueryParams(q), { platform: "mtgo", size: "32", region: "Spain", month: "2026-10", rules: "xpoint", leagues: "1" });
  assert.deepEqual(eventQueryParams(parseEventQuery({ page: "2" })), {});
});

test("filterEvents: platform (untagged is paper), size, region, month, leagues hidden by default", () => {
  const rows = [
    ev(1),
    ev(2, { platform: null, players: null, country: null }),
    ev(3, { platform: "mtgo", name: "MTGO League", players: 16, country: null }),
    ev(4, { platform: "mtgo", name: "MTGO Challenge 32", players: 40, country: null, date: "2026-09-12" }),
    ev(5, { platform: "webcam", players: 64, country: "Italy" }),
  ];
  const ids = (q: Record<string, string>) => filterEvents(rows, parseEventQuery(q)).map((e) => e.id);
  assert.deepEqual(ids({}), [1, 2, 4, 5]);
  assert.deepEqual(ids({ leagues: "1" }), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids({ platform: "paper" }), [1, 2, 5]);
  assert.deepEqual(ids({ platform: "mtgo", leagues: "1" }), [3, 4]);
  assert.deepEqual(ids({ size: "32" }), [4, 5]);
  assert.deepEqual(ids({ region: "Italy" }), [5]);
  assert.deepEqual(ids({ month: "2026-09" }), [4]);
});

test("pageOf clamps the page", () => {
  const rows = Array.from({ length: 120 }, (_, i) => i);
  assert.deepEqual(pageOf(rows, 1).rows.length, 50);
  assert.deepEqual(pageOf(rows, 3), { rows: rows.slice(100), page: 3, pages: 3 });
  assert.equal(pageOf(rows, 9).page, 3);
  assert.deepEqual(pageOf([], 4), { rows: [], page: 1, pages: 1 });
});

test("options and labels", () => {
  const rows = [ev(1), ev(2, { country: "Italy" }), ev(3), ev(4, { country: null, date: "2026-08-30" })];
  assert.deepEqual(eventCountries(rows), [
    { country: "Spain", events: 2 },
    { country: "Italy", events: 1 },
  ]);
  assert.deepEqual(eventMonths(rows), ["2026-10", "2026-08"]);
  assert.equal(whereLabel({ platform: "mtgo", country: null }), "MTGO");
  assert.equal(whereLabel({ platform: null, country: null }), "Paper");
  assert.equal(whereLabel({ platform: "paper", country: "Spain" }), "Spain");
  assert.equal(whereLabel({ platform: "webcam", country: null }), "Online (webcam)");
});

test("fieldBreakdown: decks per archetype, share, best placing", () => {
  const d = (archetype: string | null, rank_high: number | null, rank_text: string | null) => ({ archetype, rank_high, rank_text });
  const out = fieldBreakdown([d("Burn", 1, "1"), d("Goblins", 8, "5-8"), d("Burn", 4, "3-4"), d(null, 2, "2"), d("Goblins", 2, "2")]);
  assert.deepEqual(
    out.map((x) => [x.archetype, x.decks, x.bestText, x.wins]),
    [
      ["Burn", 2, "1", 1],
      ["Goblins", 2, "2", 0],
      [null, 1, "2", 0],
    ],
  );
  assert.equal(out[0].share, 0.4);
  assert.deepEqual(fieldBreakdown([]), []);
});
