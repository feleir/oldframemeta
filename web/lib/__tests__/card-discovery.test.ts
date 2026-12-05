import assert from "node:assert/strict";
import test from "node:test";
import { breakouts, cardMovers, cardRateRows, MIN_MOVE_LISTS, priceMoves, unusualWinners, type Rates } from "../card-discovery";
import type { CardRate, CardTrend, RareTop } from "../queries";

const r = (oracle_id: string, playing: number, rate: number, prevRate: number | null, significant = true) => ({ oracle_id, playing, rate, prevRate, significant });

test("breakouts: rare before, several times as common now, enough lists, beyond chance", () => {
  const rows = [
    r("staple", 900, 0.4, 0.35), // a big move in points, but no breakout
    r("brain-freeze", 40, 0.03, 0.002), // 0.2% → 3%
    r("new", 12, 0.006, 0), // from nothing
    r("too-few", 5, 0.01, 0), // 5 lists
    r("chance", 30, 0.02, 0.001, false), // not significant
    r("doubling", 20, 0.016, 0.008), // only twice as often
    r("no-prev", 30, 0.02, null),
  ];
  assert.deepEqual(
    breakouts(rows).map((x) => x.oracle_id),
    ["brain-freeze", "new"],
  );
});

const card = (oracle_id: string, playing: number, type_line = "Instant"): CardRate => ({
  oracle_id,
  name: oracle_id,
  image_normal: null,
  mana_cost: null,
  type_line,
  playing,
  main: playing,
  archetypes: 1,
});

test("cardRateRows: rates now and before, basic lands left out, significance only with a range before", () => {
  const now: Rates = { lists: 1000, cards: [card("bolt", 400), card("mountain", 600, "Basic Land — Mountain"), card("new", 50)] };
  const before: Rates = { lists: 1000, cards: [card("bolt", 300)] };
  const rows = cardRateRows(now, before);
  assert.deepEqual(
    rows.map((r) => [r.oracle_id, r.rate, r.prevRate, r.significant]),
    [
      ["bolt", 0.4, 0.3, true],
      ["new", 0.05, 0, true],
    ],
  );
  assert.deepEqual(
    cardRateRows(now, null).map((r) => [r.prevRate, r.significant]),
    [
      [null, false],
      [null, false],
    ],
  );
});

test("cardMovers: rising and falling beyond chance among cards in enough lists; cards gone fall too", () => {
  const now: Rates = { lists: 1000, cards: [card("up", 300), card("down", 100), card("tiny", 20), card("same", 200)] };
  const before: Rates = {
    lists: 1000,
    cards: [card("up", 100), card("down", 300), card("tiny", 2), card("same", 200), card("gone", 80), card("gone-few", MIN_MOVE_LISTS - 1)],
  };
  const { rising, falling } = cardMovers(cardRateRows(now, before), before);
  assert.deepEqual(
    rising.map((r) => r.oracle_id),
    ["up"],
  );
  assert.deepEqual(
    falling.map((r) => [r.oracle_id, r.rate, r.prevRate]),
    [
      ["down", 0.1, 0.3],
      ["gone", 0, 0.08],
    ],
  );
  assert.deepEqual(cardMovers(cardRateRows(now, null), null), { rising: [], falling: [] });
});

test("priceMoves: 10%+ moves of cards worth 1+ before and now, biggest first", () => {
  const rows = cardRateRows({ lists: 100, cards: [card("a", 50), card("b", 40), card("c", 30), card("d", 20)] }, null);
  const t = (price: number | null, now: number | null, before: number | null): CardTrend => ({ oracle_id: "", price, now, before });
  const trends = new Map([
    ["a", t(10, 11, 10)], // +10%
    ["b", t(5, 2, 4)], // −50%
    ["c", t(0.5, 1, 0.5)], // before under 1
    ["d", t(3, 3.1, 3)], // +3%
  ]);
  assert.deepEqual(
    priceMoves(rows, trends).map((x) => [x.r.oracle_id, Math.round(100 * x.change)]),
    [
      ["b", -50],
      ["a", 10],
    ],
  );
});

test("unusualWinners: the biggest events first, then the newest", () => {
  const w = (oracle_id: string, players: number | null, date: string): RareTop => ({
    oracle_id,
    name: oracle_id,
    lists: 1,
    deck_id: 1,
    rank_text: "1",
    players,
    event: null,
    date,
    archetype: null,
  });
  assert.deepEqual(
    unusualWinners([w("a", 30, "2026-09-01"), w("b", 80, "2026-08-01"), w("c", 30, "2026-10-01"), w("d", null, "2026-10-02")], 3).map((x) => x.oracle_id),
    ["b", "c", "a"],
  );
});
