import assert from "node:assert/strict";
import { test } from "node:test";
import { compareHidden, compareLists, parseCompareIds, type CompareCard } from "../compare";

const card = (board: "main" | "side", name: string, qty: number, price: number | null = 1, type_line = "Instant", cmc = 1): CompareCard => ({
  board,
  name,
  oracle_id: `o-${name}`,
  raw_name: name,
  qty,
  price,
  type_line,
  cmc,
});

test("the compare form keeps format and currency only", () => {
  assert.deepEqual(compareHidden("from=2026-01&to=2026-10&format=oldschool&cur=usd&card=Bolt"), { format: "oldschool", cur: "usd" });
  assert.deepEqual(compareHidden("from=2026-01"), {});
});

test("ids from the query string", () => {
  assert.deepEqual(parseCompareIds(["12", "34", "12", "x", "-3", "0", "1.5"]), [12, 34]);
  assert.deepEqual(parseCompareIds("1,2,3,4,5"), [1, 2, 3, 4], "at most four");
  assert.deepEqual(parseCompareIds(undefined), []);
});

test("one row per card and board, copies per list, differences marked", () => {
  const t = compareLists([
    { cards: [card("main", "Bolt", 4), card("main", "Mountain", 18, 0.1, "Basic Land — Mountain", 0), card("side", "Pyroblast", 2)] },
    { cards: [card("main", "Bolt", 4), card("main", "Mountain", 16, 0.1, "Basic Land — Mountain", 0), card("main", "Fireblast", 2, null, "Instant", 6)] },
  ]);
  assert.deepEqual(
    t.main.map((r) => [r.name, r.qty, r.differs]),
    [
      ["Bolt", [4, 4], false],
      ["Mountain", [18, 16], true],
      ["Fireblast", [0, 2], true],
    ],
    "cards both play first, spells before lands",
  );
  assert.deepEqual(t.side.map((r) => [r.name, r.qty]), [["Pyroblast", [2, 0]]]);
  assert.equal(t.differing, 3);
  assert.deepEqual(t.totals[0], { main: 22, side: 2, price: 4 + 1.8 + 2, missing: 0 });
  assert.equal(t.totals[1].missing, 1, "Fireblast has no price");
  assert.equal(t.totals[1].main, 22);
});

test("the same card in main and sideboard stays apart; a card named twice adds up", () => {
  const t = compareLists([{ cards: [card("main", "Bolt", 2), card("main", "Bolt", 2), card("side", "Bolt", 1)] }, { cards: [card("main", "Bolt", 4)] }]);
  assert.deepEqual(t.main[0].qty, [4, 4]);
  assert.equal(t.main[0].differs, false);
  assert.deepEqual(t.side[0].qty, [1, 0]);
});
