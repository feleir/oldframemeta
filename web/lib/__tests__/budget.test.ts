import assert from "node:assert/strict";
import test from "node:test";
import { budgetFit, budgetGroups, budgetPicker, budgetRows, cheapestFinishes, fitCounts, watchIds, watchList } from "../budget";
import type { ListPrice } from "../queries";
import { budgetSettings } from "../formats";

test("an archetype fits by its median list, or by enough cheap lists that placed", () => {
  // Burn: median 366, many cheap top-8 lists.
  assert.deepEqual(budgetFit(366, [62, 66, 120, 290, 410], 300), { fits: true, by: "placed", placedUnder: 4, cheapestPlaced: 62 });
  // Two cheap lists are not enough.
  assert.deepEqual(budgetFit(366, [62, 410, 500], 300), { fits: false, by: null, placedUnder: 1, cheapestPlaced: 62 });
  // A median that fits wins, whatever placed.
  assert.deepEqual(budgetFit(250, [], 300), { fits: true, by: "median", placedUnder: 0, cheapestPlaced: null });
  // Any budget: everything fits.
  assert.equal(budgetFit(5000, [4000], null).fits, true);
});

test("fitCounts: the picker's '8 fit · +6'", () => {
  const rows = [
    { median: 90, placed: [70] },
    { median: 240, placed: [] },
    { median: 400, placed: [190, 220, 260] },
    { median: 600, placed: [280, 290] }, // two cheap placed lists: not enough
    { median: 900, placed: [] },
  ];
  assert.deepEqual(fitCounts(rows, 100), { median: 1, placed: 0 });
  assert.deepEqual(fitCounts(rows, 250), { median: 2, placed: 0 });
  assert.deepEqual(fitCounts(rows, 300), { median: 2, placed: 1 });
  assert.deepEqual(fitCounts(rows, null), { median: 5, placed: 0 });
});

test("budgetSettings: Premodern has a €250 step; Old School without CE has dearer budgets", () => {
  assert.ok(budgetSettings("premodern", false)!.presets.includes(250));
  assert.deepEqual(budgetSettings("premodern", true), budgetSettings("premodern", false)); // no CE choice there
  const ce = budgetSettings("oldschool", true)!;
  const noCe = budgetSettings("oldschool", false)!;
  assert.ok(noCe.presets[0] > ce.presets[0]);
  assert.ok(noCe.presets.includes(noCe.default) && ce.presets.includes(ce.default));
  assert.equal(noCe.minLists, ce.minLists); // only the budgets change
  assert.ok(noCe.anyScale > noCe.presets[noCe.presets.length - 1]);
});

let nextId = 1;
const list = (aid: number | null, cheapest: number, placed = false, extra: Partial<ListPrice> = {}): ListPrice => ({
  id: nextId,
  url: null,
  source: "mtgtop8",
  aid,
  lid: nextId++,
  date: "2026-09-01",
  event: "Some Open",
  event_id: 1,
  players: placed ? 64 : 20,
  player: null,
  rank_text: placed ? "1" : null,
  rank_high: placed ? 1 : null,
  cheapest,
  original: cheapest,
  missing: 0,
  missing_original: 0,
  ...extra,
});
const archs = [
  { id: 1, name: "Burn", macro: null, summary: null, slug: "burn" },
  { id: 2, name: "Goblins", macro: null, summary: null, slug: "goblins" },
  { id: 3, name: "Rare", macro: null, summary: null, slug: "rare" },
  { id: null, name: "Unclassified", macro: null, summary: null, slug: "unclassified" },
];
const lists = [
  ...[100, 120, 140, 400, 410].map((p, i) => list(1, p, i < 3)), // Burn: median 140, three cheap top 8s
  list(1, 90, true, { event: "MTGO League", rank_high: 1 }), // a league 5-0: no standing
  list(1, 80, true, { missing: 2 }), // not fully priced
  ...[300, 320, 340, 360, 380].map((p) => list(2, p)), // Goblins: median 340
  list(3, 50), // too few lists
  list(null, 60, true), // unclassified, placed
];
const counts = [
  { month: "2026-09", aid: 1, n: 30, t8: 3 },
  { month: "2026-09", aid: 2, n: 60, t8: 3 },
  { month: "2026-09", aid: null, n: 10, t8: 1 },
];
const drivers = [{ aid: 1, oracle_id: "scroll", name: "Cursed Scroll", price: 40, total: 160 }];
const extras = new Map([["1", { lists: 7, medianPrice: 140, signature: null, colors: "R" }]]);
const rows = budgetRows({ archs, counts, lists, drivers, extras, minLists: 5, finishPlayers: 32 });

test("budgetRows: archetypes with enough priced lists, their prices, top-8 lists and cost driver", () => {
  assert.deepEqual(
    rows.map((r) => [r.name, r.share, r.lists, r.median, r.colors, r.placed, r.finish?.cheapest ?? null, r.driver]),
    [
      ["Burn", 0.3, 7, 120, "R", [100, 120, 140], 100, { oracle_id: "scroll", name: "Cursed Scroll", share: 0.25 }],
      ["Goblins", 0.6, 5, 340, "", [], null, null],
    ],
  );
});

test("budgetGroups and cheapestFinishes for a budget", () => {
  const g = budgetGroups(rows, 130);
  assert.deepEqual(
    g.fits.map((r) => r.name),
    ["Burn"],
  );
  assert.deepEqual(g.placed, []);
  const any = budgetGroups(rows, null);
  assert.deepEqual(
    any.fitting.map((r) => r.name),
    ["Goblins", "Burn"],
  );
  assert.deepEqual(
    cheapestFinishes(lists, 110, 32, 8).map((l) => [l.aid, l.cheapest]),
    [
      [null, 60],
      [1, 100],
    ],
  );
  assert.equal(cheapestFinishes(lists, null, 32, 2).length, 2);
});

test("watchList: the fitting archetypes' cost drivers with a trend, biggest rise first", () => {
  const fitting = [
    { ...rows[0], driver: { oracle_id: "scroll", name: "Cursed Scroll", share: 0.25 } },
    { ...rows[1], driver: { oracle_id: "lackey", name: "Goblin Lackey", share: 0.2 } },
    { ...rows[1], name: "Other", driver: { oracle_id: "scroll", name: "Cursed Scroll", share: 0.1 } },
  ];
  assert.deepEqual(watchIds(fitting), ["scroll", "lackey"]);
  const trends = new Map([
    ["scroll", { oracle_id: "scroll", price: 10, now: 11, before: 10 }],
    ["lackey", { oracle_id: "lackey", price: 20, now: 30, before: 20 }],
  ]);
  assert.deepEqual(
    watchList(fitting, trends).map((w) => [w.name, Math.round(100 * w.change)]),
    [
      ["Goblin Lackey", 50],
      ["Cursed Scroll", 10],
    ],
  );
  assert.deepEqual(watchList(fitting, new Map([["scroll", { oracle_id: "scroll", price: 10, now: 11, before: null }]])), []);
});

test("budgetPicker: each preset's counts and link, then Any", () => {
  const p = budgetPicker(rows, [100, 150, 400], 150, 150, "eur", (b) => `/budget?budget=${b}`);
  assert.deepEqual(
    p.map((o) => [o.key, o.label, o.note, o.more, o.href, o.active]),
    [
      ["100", "€100", "0 fit", 0, "/budget?budget=100", false],
      ["150", "€150", "1 fits", 0, "/budget?budget=null", true],
      ["400", "€400", "2 fit", 0, "/budget?budget=400", false],
      ["any", "Any", "2 priced", 0, "/budget?budget=any", false],
    ],
  );
  assert.equal(p[1].title, "€150: 1 archetype fits by the median list");
});
