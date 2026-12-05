import assert from "node:assert/strict";
import test from "node:test";
import { buildOrder, type BuildCard } from "../build-order";

const c = (name: string, qty: number, price: number | null, board: "main" | "side" = "main", type_line = "Instant"): BuildCard => ({
  key: name,
  name,
  board,
  qty,
  price,
  type_line,
});

test("steps: core first, then usual picks and the list's own choices, sideboard, dear upgrades last", () => {
  const cards = [
    c("Lightning Bolt", 4, 1),
    c("Fireblast", 4, 3),
    c("Cursed Scroll", 2, 50), // 100 of 175: an upgrade whatever its share
    c("Price of Progress", 4, 2), // in 70% of the lists
    c("Pyrostatic Pillar", 2, 2.5), // in 20%
    c("Mountain", 18, 0.2, "main", "Basic Land — Mountain"), // left out
    c("Pyroblast", 3, 1, "side"),
    c("Mystery Card", 1, null), // no price, in 10%
  ];
  const share = new Map([
    ["Lightning Bolt", 1],
    ["Fireblast", 0.95],
    ["Cursed Scroll", 0.6],
    ["Price of Progress", 0.7],
    ["Pyrostatic Pillar", 0.2],
    ["Mystery Card", 0.1],
  ]);
  const steps = buildOrder(cards, share, new Map([["Pyroblast", 0.8]]));
  assert.deepEqual(
    steps.map((s) => [s.kind, s.cards.map((x) => x.name), s.cost, s.total, s.unpriced]),
    [
      ["core", ["Fireblast", "Lightning Bolt"], 16, 16, 0],
      ["usual", ["Price of Progress"], 8, 24, 0],
      ["choices", ["Pyrostatic Pillar", "Mystery Card"], 5, 29, 1],
      ["side", ["Pyroblast"], 3, 32, 0],
      ["upgrades", ["Cursed Scroll"], 100, 132, 0],
    ],
  );
  assert.equal(steps[3].cards[0].share, 0.8); // sideboard shares come from the sideboard
});

test("a core card is never an upgrade, however dear", () => {
  const steps = buildOrder([c("Mox Diamond", 4, 700), c("Stasis", 4, 8)], new Map([["Mox Diamond", 0.9], ["Stasis", 1]]), new Map());
  assert.deepEqual(steps.map((s) => s.kind), ["core"]);
  assert.deepEqual(buildOrder([], new Map(), new Map()), []);
});
