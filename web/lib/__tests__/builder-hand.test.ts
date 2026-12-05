import assert from "node:assert/strict";
import test from "node:test";
import { deal, draw, library, mulligan, shuffle, toBottom } from "../builder-hand";

const lines = [
  { key: "bolt", name: "Lightning Bolt", board: "main" as const, qty: 4 },
  { key: "mtn", name: "Mountain", board: "main" as const, qty: 18 },
  { key: "pyro", name: "Pyroblast", board: "side" as const, qty: 3 },
];
// A fixed sequence: deterministic shuffles.
const seq = (xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length];
};

test("library: one card per main-deck copy, sideboard left out", () => {
  const lib = library(lines);
  assert.equal(lib.length, 22);
  assert.equal(new Set(lib.map((c) => c.id)).size, 22);
  assert.equal(lib.filter((c) => c.key === "bolt").length, 4);
});

test("shuffle keeps every card and does not touch its input", () => {
  const xs = [1, 2, 3, 4, 5];
  const out = shuffle(xs, seq([0.1, 0.9, 0.5, 0.3]));
  assert.deepEqual([...out].sort(), xs);
  assert.deepEqual(xs, [1, 2, 3, 4, 5]);
  // rng 0 every time: each card swaps with the first, a rotation.
  assert.deepEqual(shuffle(xs, () => 0), [2, 3, 4, 5, 1]);
});

test("deal, London mulligan, bottom, draw", () => {
  const lib = library(lines);
  const h = deal(lib, Math.random);
  assert.equal(h.hand.length, 7);
  assert.equal(h.library.length, 15);
  assert.equal(h.bottom, 0);
  // A mulligan: seven new cards, one to put on the bottom; no draw until then.
  const m = mulligan(h, Math.random);
  assert.equal(m.mulligans, 1);
  assert.equal(m.hand.length, 7);
  assert.equal(m.bottom, 1);
  assert.equal(draw(m), m);
  const b = toBottom(m, 0);
  assert.equal(b.hand.length, 6);
  assert.equal(b.library[b.library.length - 1], m.hand[0]);
  assert.equal(b.bottom, 0);
  assert.equal(toBottom(b, 0), b); // nothing more to put back
  const d = draw(b);
  assert.equal(d.hand.length, 7);
  assert.equal(d.hand[6], b.library[0]);
  assert.equal(d.drawn, 1);
  // Every card stays in the game.
  assert.equal(d.hand.length + d.library.length, 22);
});

test("small decks: the hand is what there is; mulligans stop before an empty hand", () => {
  const lib = library([{ key: "x", name: "X", board: "main", qty: 3 }]);
  const h = deal(lib, Math.random);
  assert.equal(h.hand.length, 3);
  assert.equal(draw(h), h); // empty library
  let m = h;
  for (let i = 0; i < 5; i++) m = mulligan(m, Math.random);
  assert.equal(m.mulligans, 2);
  assert.deepEqual(deal([], Math.random).hand, []);
});
