import assert from "node:assert/strict";
import test from "node:test";
import { atLeastOne, choose, deckStats, drawOdds, hypergeom, LAND_COUNTS, landsInHand, seenBy, type StatCard, type StatLine } from "../deck-stats";

const close = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("choose: binomial coefficients, 0 outside the range", () => {
  assert.equal(choose(5, 2), 10);
  assert.equal(choose(60, 0), 1);
  close(choose(60, 7), 386206920, 1e-3);
  assert.equal(choose(3, 4), 0);
  assert.equal(choose(3, -1), 0);
});

test("hypergeom: the odds of each count add up to 1 and match hand-worked values", () => {
  // 24 lands in 60, 7 cards: P(0) = C(36,7)/C(60,7).
  close(hypergeom(60, 24, 7, 0), choose(36, 7) / choose(60, 7));
  close(hypergeom(60, 24, 7, 0), 0.02155, 1e-4);
  const all = [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, k) => a + hypergeom(60, 24, 7, k), 0);
  close(all, 1, 1e-9);
  // More draws than cards: the whole deck is drawn.
  assert.equal(hypergeom(5, 2, 9, 2), 1);
});

test("atLeastOne: the classic 4-of in 60 numbers", () => {
  close(atLeastOne(60, 4, 7), 0.39949, 1e-4); // opening hand
  close(atLeastOne(60, 4, 8), 0.44482, 1e-4); // turn 1 on the draw
  close(atLeastOne(60, 1, 7), 7 / 60, 1e-9);
  assert.equal(atLeastOne(60, 0, 7), 0);
  assert.equal(atLeastOne(0, 4, 7), 0);
  assert.equal(atLeastOne(5, 4, 7), 1);
});

test("landsInHand: 0, 1, 2, 3, 4, 5 and 6+ lands, summing to 1, as C(24,k)·C(36,7−k)/C(60,7) works out", () => {
  const p = landsInHand(60, 24);
  assert.equal(p.length, 7);
  assert.equal(LAND_COUNTS.length, 7);
  close(p.reduce((a, b) => a + b, 0), 1, 1e-9);
  // Worked out apart from the code (exact binomials over 386,206,920 hands): 24 lands in 60.
  [0.021615, 0.121041, 0.269415, 0.308704, 0.196448, 0.069335].forEach((v, k) => close(p[k], v, 1e-6));
  close(p[6], 0.012546 + 0.000896, 1e-6); // 6 or 7 lands
  assert.deepEqual(landsInHand(60, 0), [1, 0, 0, 0, 0, 0, 0]);
  // A 40-card deck with 17 lands, and a deck of fewer than 7 cards (the whole deck is the hand).
  close(landsInHand(40, 17)[2], (choose(17, 2) * choose(23, 5)) / choose(40, 7));
  assert.deepEqual(landsInHand(5, 5), [0, 0, 0, 0, 0, 1, 0]);
});

test("seenBy and drawOdds: one more card each turn, one more on the draw", () => {
  assert.deepEqual([1, 2, 3, 4].map((t) => seenBy(t, false)), [7, 8, 9, 10]);
  assert.deepEqual([1, 2, 3, 4].map((t) => seenBy(t, true)), [8, 9, 10, 11]);
  const play = drawOdds(60, false);
  const draw = drawOdds(60, true);
  assert.deepEqual(play.map((r) => r.copies), [4, 3, 2, 1]);
  close(play[0].p[0], 0.39949, 1e-4);
  close(draw[0].p[0], play[0].p[1], 1e-12); // turn 1 on the draw = turn 2 on the play
  for (const r of play) for (let i = 1; i < 4; i++) assert.ok(r.p[i] > r.p[i - 1]);
});

const card = (type_line: string, extra: Partial<StatCard> = {}): StatCard => ({ type_line, mana_cost: null, cmc: null, price: null, ...extra });
const cards = new Map<string, StatCard>([
  ["bolt", card("Instant", { mana_cost: "{R}", cmc: 1, price: 2 })],
  ["guide", card("Creature — Human Monk", { mana_cost: "{R}", cmc: 1, price: 1 })],
  ["blast", card("Instant", { mana_cost: "{4}{R}{R}", cmc: 6, price: 5 })],
  ["helix", card("Instant", { mana_cost: "{R}{W}", cmc: 2, price: null })],
  ["mtn", card("Basic Land — Mountain", { price: 0.1 })],
  ["plateau", card("Land — Mountain Plains", { price: 100 })],
  ["pyro", card("Instant", { mana_cost: "{R}", cmc: 1, price: 0.5 })],
  ["new", card("Sorcery", { mana_cost: "{2}{R}", cmc: null })],
]);
const line = (key: string, qty: number, board: StatLine["board"] = "main"): StatLine => ({ key, name: key, board, qty });

test("deckStats: types, lands and spells, average mana value, curve", () => {
  const s = deckStats([line("bolt", 4), line("guide", 4), line("blast", 2), line("helix", 2), line("mtn", 16), line("plateau", 2), line("pyro", 3, "side"), line("gone", 0)], cards);
  assert.equal(s.main, 30);
  assert.equal(s.side, 3);
  assert.deepEqual(s.types, [
    { group: "Creatures", count: 4 },
    { group: "Instants", count: 8 },
    { group: "Lands", count: 18 },
  ]);
  assert.equal(s.lands, 18);
  assert.equal(s.spells, 12);
  close(s.avgMv!, (4 * 1 + 4 * 1 + 2 * 6 + 2 * 2) / 12, 1e-12);
  assert.equal(s.unknownMv, 0);
  assert.deepEqual(s.curve, [8, 2, 0, 0, 0, 2]);
});

test("deckStats: colour symbols × copies beside the lands making each colour", () => {
  const s = deckStats([line("bolt", 4), line("blast", 2), line("helix", 2), line("mtn", 16), line("plateau", 2)], cards);
  // R: 4 + 2×2 + 2 = 10; W: 2. Lands: R 18, W 2.
  assert.deepEqual(
    s.colours.map((c) => [c.colour, c.pips, c.lands]),
    [
      ["W", 2, 2],
      ["R", 10, 18],
    ],
  );
  close(s.colours[1].share, 10 / 12, 1e-12);
  // A fetch land's other colour is left out when no spell asks for it; lands alone show their colours.
  const fetch = new Map([...cards, ["Bloodstained Mire", card("Land", {})] as [string, StatCard]]);
  assert.deepEqual(deckStats([line("bolt", 4), line("Bloodstained Mire", 4)], fetch).colours.map((c) => c.colour), ["R"]);
  assert.deepEqual(deckStats([line("plateau", 2)], cards).colours.map((c) => [c.colour, c.lands]), [["W", 2], ["R", 2]]);
});

test("deckStats: price by board, unpriced lines counted apart; unknown mana values left out of the average", () => {
  const s = deckStats([line("bolt", 4), line("helix", 2), line("new", 2), line("pyro", 2, "side")], cards);
  close(s.price.main, 8, 1e-12);
  close(s.price.side, 1, 1e-12);
  assert.equal(s.price.unpriced, 2); // helix, new
  assert.equal(s.unknownMv, 2);
  close(s.avgMv!, (4 + 4) / 6, 1e-12);
});

test("deckStats: an empty list has no odds and no average", () => {
  const s = deckStats([line("pyro", 2, "side")], cards);
  assert.equal(s.main, 0);
  assert.equal(s.hand, null);
  assert.equal(s.draws, null);
  assert.equal(s.avgMv, null);
  assert.deepEqual(s.types, []);
});
