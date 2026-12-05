import assert from "node:assert/strict";
import test from "node:test";
import type { CardCount } from "../queries";
import { recentMoves } from "../recent";

const WEEKS = Array.from({ length: 12 }, (_, i) => `2026-0${Math.floor(i / 4) + 7}-0${(i % 4) + 1}`); // 12 keys, oldest first
const cc = (period: string, name: string, lists: number, board: "main" | "side" = "main"): CardCount => ({
  period,
  board,
  key: name,
  oracle_id: name,
  name,
  lists,
  copies: lists * 4,
});

test("cards picked up or dropped in the last 4 weeks against the 8 before, beyond chance", () => {
  const lists = new Map(WEEKS.map((w) => [w, 10])); // 80 lists before, 40 now
  const counts: CardCount[] = [];
  WEEKS.forEach((w, i) => {
    const recent = i >= 8;
    counts.push(cc(w, "Brain Freeze", recent ? 6 : 0)); // 0% → 60%
    counts.push(cc(w, "Misdirection", recent ? 2 : 7)); // 70% → 20%
    counts.push(cc(w, "Annul", recent ? 2 : 1)); // 10% → 20%: within chance
    counts.push(cc(w, "Island", recent ? 10 : 2)); // basic: never
    counts.push(cc(w, "Back to Basics", recent ? 8 : 3, "side")); // 30% → 80% in sideboards
  });
  const r = recentMoves(counts, lists, WEEKS);
  assert.equal(r.enough, true);
  assert.deepEqual([r.beforeLists, r.nowLists], [80, 40]);
  assert.deepEqual(
    r.rising.map((m) => [m.name, m.board, Math.round(100 * m.before), Math.round(100 * m.now)]),
    [
      ["Brain Freeze", "main", 0, 60],
      ["Back to Basics", "side", 30, 80],
    ],
  );
  assert.deepEqual(r.falling.map((m) => m.name), ["Misdirection"]);
});

test("too few lists on either side: nothing is said", () => {
  const lists = new Map(WEEKS.map((w, i) => [w, i >= 8 ? 2 : 10]));
  const r = recentMoves([cc(WEEKS[11], "Brain Freeze", 2)], lists, WEEKS);
  assert.equal(r.enough, false);
  assert.deepEqual([r.rising, r.falling], [[], []]);
});
