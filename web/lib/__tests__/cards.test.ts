// Card keys (oracle id, else raw:<name>), and basic lands by type line and by name (Ice Age snow
// basics included), in JS and SQL alike.
import assert from "node:assert/strict";
import test from "node:test";
import { cardKeyOf, isBasic, isBasicName, isRawKey, NOT_BASIC_SQL, rawKey, rawName } from "../cards";
import { compare, copyGaps, type ListCard } from "../decklist";

test("basic lands by type line: snow basics too, Snow-Covered duals and other lands not", () => {
  assert.equal(isBasic("Basic Land — Mountain"), true);
  assert.equal(isBasic("Basic Snow Land — Island"), true);
  assert.equal(isBasic("Snow Land"), false);
  assert.equal(isBasic("Land — Mountain Forest"), false);
  assert.equal(isBasic("Legendary Land"), false);
  assert.equal(isBasic(null), false);
  assert.equal(isBasic(undefined), false);
});

test("basic lands by name", () => {
  assert.equal(isBasicName("Island"), true);
  assert.equal(isBasicName("Snow-Covered Island"), true);
  assert.equal(isBasicName("Mishra's Factory"), false);
  assert.equal(isBasicName("Island Sanctuary"), false);
});

test("the SQL test leaves out every basic, snow basics too", () => {
  assert.match(NOT_BASIC_SQL, /NOT LIKE 'Basic %'/);
  assert.ok("Basic Snow Land — Island".startsWith("Basic "));
});

test("a snow basic is neither an unusual pick nor a copy gap", () => {
  const card = (name: string, qty: number, type_line: string): ListCard => ({ board: "main", name, qty, type_line, key: name, price: null });
  const rates = [
    { key: "Fireblast", name: "Fireblast", lists: 10, copies: 40, total: 10 },
    { key: "Snow-Covered Island", name: "Snow-Covered Island", lists: 10, copies: 40, total: 10, type_line: "Basic Snow Land — Island" },
  ];
  const mine = [card("Fireblast", 4, "Instant"), card("Snow-Covered Island", 18, "Basic Snow Land — Island"), card("Swamp", 2, "Basic Land — Swamp")];
  assert.deepEqual(compare(mine, rates, 1)!.unusual, []);
  assert.deepEqual(copyGaps(mine, rates), []);
});

test("copyGaps: staples at an unusual count, most played first", () => {
  const rates = [
    { key: "pop", name: "Price of Progress", lists: 90, copies: 360, total: 100 },
    { key: "bolt", name: "Lightning Bolt", lists: 100, copies: 400, total: 100 },
    { key: "keg", name: "Powder Keg", lists: 30, copies: 60, total: 100 },
    { key: "mtn", name: "Mountain", lists: 100, copies: 1100, total: 100, type_line: "Basic Land — Mountain" },
  ];
  const mine = [
    { key: "pop", name: "Price of Progress", qty: 2 },
    { key: "bolt", name: "Lightning Bolt", qty: 4 },
    { key: "keg", name: "Powder Keg", qty: 4 },
    { key: "mtn", name: "Mountain", qty: 16 },
  ];
  assert.deepEqual(copyGaps(mine, rates), [{ key: "pop", name: "Price of Progress", mine: 2, usual: 4, share: 0.9 }]);
  assert.deepEqual(copyGaps(mine, []), []);
});

test("card keys: the oracle id, else raw: and the name as written", () => {
  assert.equal(cardKeyOf({ oracle_id: "abc", name: "X" }), "abc");
  assert.equal(cardKeyOf({ oracle_id: null, name: "Made Up" }), "raw:Made Up");
  assert.equal(rawKey("Made Up"), "raw:Made Up");
  assert.equal(isRawKey("raw:Made Up"), true);
  assert.equal(isRawKey("abc"), false);
  assert.equal(rawName("raw:Made Up"), "Made Up");
  assert.equal(rawName("abc"), "abc");
});
