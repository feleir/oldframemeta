// evolutionState: board and periods from the URL and the page's data, lists per period, the quarter cut.
import assert from "node:assert/strict";
import test from "node:test";
import { compactMonth, evolutionState, type EvolutionData } from "../evolution-state";
import type { CardCount } from "../queries";

const count = (period: string, key: string, lists: number, board: "main" | "side" = "main"): CardCount => ({
  period,
  board,
  key,
  oracle_id: key,
  name: key,
  lists,
  copies: 4 * lists,
});

const data = (over: Partial<EvolutionData>): EvolutionData => ({
  profile: { grans: ["month", "week"] },
  gran: "month",
  defaultGran: "month",
  evoMonths: ["2026-08", "2026-09", "2026-10"],
  evoWeeks: [],
  evoQuarters: ["2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3"],
  evoYears: [],
  lists: [
    { month: "2026-08", date: "2026-08-03" },
    { month: "2026-09", date: "2026-09-10" },
    { month: "2026-09", date: "2026-09-11" },
    { month: "2026-07", date: "2026-07-01" }, // before the window
  ],
  evoCards: [count("2026-08", "bolt", 1), count("2026-09", "bolt", 2), count("2026-09", "pyro", 1, "side")],
  ...over,
});

test("compactMonth: 'Oct ’26'", () => {
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  names.forEach((n, i) => assert.equal(compactMonth(`2026-${String(i + 1).padStart(2, "0")}`), `${n} ’26`));
});

test("evolutionState: months, lists per month, main deck by default, side with evo=side", () => {
  const s = evolutionState(data({}), {});
  assert.equal(s.board, "main");
  assert.equal(s.gran, "month");
  assert.deepEqual(s.keys, ["2026-08", "2026-09", "2026-10"]);
  assert.deepEqual(s.evo.lists, [1, 2, 0]);
  assert.deepEqual(
    [...s.evo.rows.moving, ...s.evo.rows.flex, ...s.evo.rows.core].map((r) => r.key),
    ["bolt"],
  );
  assert.equal(s.short("2026-10"), "Oct");
  const side = evolutionState(data({}), { evo: "side" });
  assert.equal(side.board, "side");
  assert.deepEqual(
    [...side.evo.rows.moving, ...side.evo.rows.flex, ...side.evo.rows.core].map((r) => r.key),
    ["pyro"],
  );
});

test("evolutionState: quarters start at the first quarter with lists", () => {
  const s = evolutionState(
    data({
      profile: { grans: ["quarter", "year"] },
      gran: "quarter",
      defaultGran: "year",
      lists: [
        { month: "2026-02", date: "2026-02-01" },
        { month: "2026-08", date: "2026-08-01" },
      ],
      evoCards: [count("2026-Q1", "drain", 1)],
    }),
    {},
  );
  assert.deepEqual(s.keys, ["2026-Q1", "2026-Q2", "2026-Q3"]);
  assert.deepEqual(s.evo.lists, [1, 0, 1]);
  assert.equal(s.defaultGran, "year");
  assert.deepEqual(s.grans, ["quarter", "year"]);
  assert.deepEqual(s.stories, []);
});
