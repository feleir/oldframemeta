// Matchups: cells, the 10-match floor, mirrors, the top archetypes and one archetype's best and worst.
import test from "node:test";
import assert from "node:assert/strict";
import { cellOf, cellPct, cellRange, matchupsOf, matrix, MIN_CELL } from "../matchups";
import { shareCheck, type ShareBounds } from "../share-links";

const close = (a: number, b: number, eps = 5e-4) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

// Burn (1) beat Goblins (2) 8 times in 10, drew once; each match appears from both sides, as the SQL gives it.
const ROWS = [
  { a: 1, b: 2, wins: 8, losses: 2, draws: 1 },
  { a: 2, b: 1, wins: 2, losses: 8, draws: 1 },
  { a: 1, b: 1, wins: 5, losses: 5, draws: 2 }, // five Burn mirrors and one drawn (shows twice)
  { a: 1, b: 3, wins: 3, losses: 2, draws: 0 },
  { a: 3, b: 1, wins: 2, losses: 3, draws: 0 },
  { a: 2, b: 3, wins: 1, losses: 0, draws: 0 },
  { a: 3, b: 2, wins: 0, losses: 1, draws: 0 },
];

test("a cell is wins ÷ (wins + losses) with the Wilson interval; draws stay out", () => {
  const c = cellOf(ROWS[0]);
  assert.equal(c.matches, 10);
  assert.equal(c.draws, 1);
  close(c.p, 0.8);
  close(c.lo, 0.4902); // as lib/winrate.ts: 8 of 10
  close(c.hi, 0.9433);
  assert.equal(c.enough, true);
  assert.equal(cellPct(c.p), "80%");
  assert.equal(cellRange(c), "49–94%");
  assert.equal(cellOf(ROWS[3]).enough, false);
  assert.equal(cellOf(ROWS[3]).matches < MIN_CELL, true);
});

test("a mirror is a count, never a rate", () => {
  const m = cellOf(ROWS[2]);
  assert.equal(m.mirror, true);
  assert.equal(m.enough, false);
  assert.equal(m.matches, 6); // five decided, one drawn
  assert.equal(m.draws, 1);
});

test("the matrix orders archetypes by matches and counts each match once", () => {
  const m = matrix(ROWS, 2);
  // Burn: 11 vs Goblins + 6 mirrors + 5 vs 3 = 22; Goblins: 11 + 1 = 12; 3: 6.
  assert.deepEqual(m.order, [1, 2]);
  assert.equal(m.matches.get(1), 22);
  assert.equal(m.total, 11 + 6 + 5 + 1);
  assert.equal(m.cell(2, 1)?.p, 0.2);
  assert.equal(m.cell(1, 4), undefined);
});

test("an archetype's matchups: enough matches only, best first, the mirror and the thin ones apart", () => {
  const mine = matchupsOf(ROWS, 1);
  assert.deepEqual(mine.cells.map((c) => c.b), [2]);
  assert.equal(mine.mirror?.matches, 6);
  assert.equal(mine.thin, 5);
  assert.deepEqual(matchupsOf(ROWS, 3).cells, []);
});

test("/matchups share links keep the filter bar and nothing else", () => {
  const b: ShareBounds = { first: "2025-11", last: "2026-11", card: () => null, archetype: () => true, country: () => null };
  assert.deepEqual(shareCheck("/matchups?platform=paper&from=2026-01&sort=x", "premodern", false, b), {
    url: "/matchups?from=2026-01&platform=paper",
    dropped: ["sort"],
    filtered: true,
  });
});
