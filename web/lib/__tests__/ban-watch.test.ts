import assert from "node:assert/strict";
import test from "node:test";
import { banWindows, changeOf, hitArchetypes, onTop, playRate, tally } from "../ban-watch";
import type { CardArchetypeUse, MonthCount } from "../queries";

const mc = (aid: number | null, n: number, month = "2026-02"): MonthCount => ({ month, aid, n, t8: 0 });
const use = (aid: number | null, lists: number, playing: number): CardArchetypeUse => ({
  aid,
  decks: lists,
  lists,
  playing,
  main: playing,
  side: 0,
  main_copies: 4 * playing,
  side_copies: 0,
});

test("windows around a change: whole months, the same length on both sides", () => {
  // Parallax Tide, 18 Jan 2026, data from Nov 2025: two months before, two after.
  assert.deepEqual(banWindows("2026-01-18", "2025-11", "2026-10"), { before: ["2025-11", "2025-12"], after: ["2026-02", "2026-03"] });
  // With room on both sides, three months each.
  assert.deepEqual(banWindows("2026-06-02", "2025-11", "2026-10"), { before: ["2026-03", "2026-05"], after: ["2026-07", "2026-09"] });
  // No whole month before the data starts, or after it ends: nothing to compare.
  assert.equal(banWindows("2025-11-20", "2025-11", "2026-10"), null);
  assert.equal(banWindows("2026-10-05", "2025-11", "2026-10"), null);
});

test("the archetypes a card was part of, and its play rate", () => {
  const before = [use(1, 100, 95), use(2, 40, 30), use(3, 200, 10), use(4, 8, 8), use(null, 50, 40)];
  assert.deepEqual(
    hitArchetypes(before).map((h) => h.aid),
    [1, 2], // 3 plays it in 5% of lists, 4 has too few lists, unclassified gets no row
  );
  const r = playRate(before);
  assert.equal(r.playing, 183);
  assert.equal(r.lists, 398);
  assert.equal(playRate([]).rate, null);
});

test("on top: field share and top-8 share with their change", () => {
  const field = [mc(1, 300), mc(2, 200), mc(3, 100), mc(null, 400)];
  const top8 = [mc(1, 100), mc(2, 40), mc(3, 60)];
  const prevField = [mc(1, 200, "2026-01"), mc(2, 200, "2026-01"), mc(null, 600, "2026-01")];
  const prevTop8 = [mc(1, 50, "2026-01"), mc(2, 50, "2026-01"), mc(3, 100, "2026-01")];
  const rows = onTop(field, top8, prevField, prevTop8, 2);
  assert.deepEqual(rows.map((r) => r.key), ["1", "2"]);
  assert.equal(rows[0].field.b, 0.3);
  assert.equal(rows[0].field.a, 0.2);
  assert.equal(rows[0].field.significant, true);
  assert.equal(rows[0].top8.b, 0.5);
  assert.equal(rows[0].top8.a, 0.25);
  // A key missing on one side is 0 there.
  const c = changeOf("9", tally(field), tally(top8));
  assert.equal(c.a, 0);
  assert.equal(c.significant, false);
});
