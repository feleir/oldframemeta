import assert from "node:assert/strict";
import test from "node:test";
import { curve, needs, pips, produces, sources } from "../mana";

test("lands make the colours of their basic land types; other lands and producers come from the table", () => {
  assert.equal(produces({ name: "Mountain", type_line: "Basic Land — Mountain" }), "R");
  assert.equal(produces({ name: "Snow-Covered Forest", type_line: "Basic Snow Land — Forest" }), "G");
  assert.equal(produces({ name: "Typed Dual", type_line: "Land — Mountain Forest" }), "RG");
  assert.equal(produces({ name: "Karplusan Forest", type_line: "Land" }), "RG"); // "Forest" in the name, not the type line
  assert.equal(produces({ name: "City of Brass", type_line: "Land" }), "WUBRG");
  assert.equal(produces({ name: "Wooded Foothills", type_line: "Land" }), "RG");
  assert.equal(produces({ name: "Wasteland", type_line: "Land" }), "C");
  assert.equal(produces({ name: "Maze of Ith", type_line: "Land" }), "");
  assert.equal(produces({ name: "Treva's Ruins", type_line: "Land — Lair" }), "WUG");
  assert.equal(produces({ name: "Llanowar Elves", type_line: "Creature — Elf Druid" }), "G");
  assert.equal(produces({ name: "Lightning Bolt", type_line: "Instant" }), "");
  assert.equal(produces({ name: "Some New Land", type_line: "Land" }), null);
});

test("sources count copies per colour, a two-colour source for each, unknown lands apart", () => {
  const s = sources([
    { name: "Mountain", type_line: "Basic Land — Mountain", qty: 14 },
    { name: "Wooded Foothills", type_line: "Land", qty: 4 },
    { name: "City of Brass", type_line: "Land", qty: 1 },
    { name: "Some New Land", type_line: "Land", qty: 2 },
    { name: "Lightning Bolt", type_line: "Instant", qty: 4 },
  ]);
  assert.deepEqual(s.by, { W: 1, U: 1, B: 1, R: 19, G: 5 });
  assert.deepEqual(s.unknown, ["Some New Land"]);
});

test("pips and needs: coloured symbols per colour, the most in one card, lands left out", () => {
  assert.deepEqual(pips("{1}{R}{R}"), { R: 2 });
  assert.deepEqual(pips("{R/G}"), { R: 1, G: 1 });
  assert.deepEqual(pips(null), {});
  assert.deepEqual(
    needs([
      { type_line: "Instant", mana_cost: "{R}", qty: 4 },
      { type_line: "Sorcery", mana_cost: "{1}{R}{R}", qty: 2 },
      { type_line: "Creature", mana_cost: "{G}", qty: 3 },
      { type_line: "Land", mana_cost: null, qty: 20 },
    ]),
    [
      { colour: "R", cards: 6, most: 2 },
      { colour: "G", cards: 3, most: 1 },
    ],
  );
});

test("curve: non-land copies by mana value, ≤1 to 6+", () => {
  assert.deepEqual(
    curve([
      { type_line: "Instant", cmc: 1, qty: 4 },
      { type_line: "Artifact", cmc: 0, qty: 1 },
      { type_line: "Sorcery", cmc: 3, qty: 2 },
      { type_line: "Creature", cmc: 8, qty: 1 },
      { type_line: "Land", cmc: 0, qty: 20 },
      { type_line: null, cmc: null, qty: 1 },
    ]),
    [5, 0, 2, 0, 0, 1],
  );
});
