// Small-sample honesty (lib/evolution.ts): the Old School default time step, leading empty
// periods, thin tables, rows of a table whose every period is under 5 lists, and the ways to widen
// thin filters.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultGran, EVO, EVO_RULES, evolutionFrom, firstWithLists, widenings } from "../evolution";
import type { Filters } from "../filters";
import type { CardCount } from "../queries";

test("defaultGran: Old School takes years when the median quarter has under 5 lists", () => {
  const os = ["quarter", "year"] as const;
  assert.equal(defaultGran(os, [2, 0, 3, 1, 6, 4]), "year"); // median 2.5
  assert.equal(defaultGran(os, [4, 5, 6, 9]), "quarter"); // median 5.5
  assert.equal(defaultGran(os, [EVO.thinLists, EVO.thinLists]), "quarter");
  assert.equal(defaultGran(os, []), "quarter"); // no lists: nothing to decide on
  assert.equal(defaultGran(["month", "week"], [0, 1, 1]), "month"); // no coarser step offered
});

test("firstWithLists: the first period with lists", () => {
  assert.equal(firstWithLists([0, 0, 3, 0, 2]), 2);
  assert.equal(firstWithLists([1, 0]), 0);
  assert.equal(firstWithLists([0, 0]), 0);
});

const count = (period: string, lists: number): CardCount => ({ period, board: "main", key: "c1", oracle_id: "c1", name: "Card", lists, copies: lists });

test("thin tables: Evolution.thin when no period reaches minLists", () => {
  const rules = EVO_RULES.year; // minLists 8
  const evo = evolutionFrom([count("2024", 1), count("2025", 3), count("2026", 6)], [2, 6, 7], ["2024", "2025", "2026"], "main", rules);
  assert.ok(evo.thin);
  const solid = evolutionFrom([count("2025", 3), count("2026", 6)], [2, 9], ["2025", "2026"], "main", rules);
  assert.ok(!solid.thin);
  assert.deepEqual(solid.reliable, [false, true]);
});

const F: Filters = { from: "2026-08", to: "2026-10", minPlayers: 32, platform: "paper", top8: true, country: "Spain", rules: null, format: "premodern" };

test("widenings: one change each, only those that apply", () => {
  const w = widenings(F, "2020-01");
  assert.deepEqual(
    w.map((x) => x.label),
    ["every placing, not only top 8", "events of any size", "MTGO and paper", "every region", "the last 12 months"],
  );
  assert.equal(w[0].filters.top8, false);
  assert.equal(w[0].filters.minPlayers, 32); // the others stay
  assert.equal(w[4].filters.from, "2025-11");
  assert.equal(w[4].filters.to, "2026-10");
  assert.deepEqual(widenings({ ...F, top8: false, minPlayers: 0, platform: "all", country: null }, "2020-01", false), []);
});

test("widenings: the range grows to the next step, never before the first month", () => {
  const plain = { ...F, top8: false, minPlayers: 0, platform: "all" as const, country: null };
  assert.equal(widenings({ ...plain, from: "2025-11" }, "2020-01")[0].label, "the last 2 years");
  assert.equal(widenings({ ...plain, from: "2025-11" }, "2025-01")[0].filters.from, "2025-01");
  assert.deepEqual(widenings({ ...plain, from: "2025-01" }, "2025-01"), []); // already from the start
  assert.equal(widenings({ ...plain, rules: "xpoint" }, "2026-08")[0].label, "every rule set");
});

test("every period under 5 lists: rows read on all the lists pooled, no change", () => {
  const counts = [count("2026-01", 1), { ...count("2026-03", 1), key: "c2", oracle_id: "c2", name: "Other" }, count("2026-03", 1)];
  const evo = evolutionFrom(counts, [1, 0, 2], ["2026-01", "2026-02", "2026-03"], "main", EVO_RULES.month);
  const c1 = evo.rows.flex.find((r) => r.key === "c1")!; // 67% is under the core line
  assert.equal(Math.round(c1.mean), 67); // 2 of 3 lists
  assert.equal(c1.change, null);
  assert.equal(evo.rows.moving.length, 0);
  assert.equal(evo.rows.flex.find((r) => r.key === "c2")!.change, null);
});
