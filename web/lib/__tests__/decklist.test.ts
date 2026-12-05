import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, deckText, groupOf, grouped, tcgplayerMassEntry, totals, type ListCard } from "../decklist";

const c = (name: string, qty: number, type_line: string, board: "main" | "side" = "main", price: number | null = 1): ListCard => ({
  name,
  qty,
  type_line,
  board,
  key: name.toLowerCase(),
  price,
});

test("groups by type line: creatures first, land creatures are creatures", () => {
  assert.equal(groupOf("Artifact Creature — Golem"), "Creatures");
  assert.equal(groupOf("Land"), "Lands");
  assert.equal(groupOf("Legendary Enchantment"), "Enchantments");
  assert.equal(groupOf(null), "Other");
  const g = grouped([c("Bolt", 4, "Instant"), c("Mountain", 18, "Basic Land — Mountain"), c("Jackal Pup", 4, "Creature — Jackal")]);
  assert.deepEqual(g.map((x) => [x.group, x.count]), [["Creatures", 4], ["Instants", 4], ["Lands", 18]]);
});

test("totals and the text export", () => {
  const cards = [c("Lightning Bolt", 4, "Instant", "main", 2), c("Mountain", 20, "Basic Land", "main", null), c("Pyroblast", 3, "Instant", "side", 10)];
  assert.deepEqual(totals(cards), { count: 27, price: 38, missing: 1 });
  assert.equal(deckText(cards), "4 Lightning Bolt\n20 Mountain\n\nSideboard\n3 Pyroblast");
  assert.equal(deckText([cards[0]]), "4 Lightning Bolt");
});

test("TCGplayer mass entry adds main and sideboard copies of a card", () => {
  const url = tcgplayerMassEntry([c("Fireblast", 3, "Instant"), c("Fireblast", 1, "Instant", "side"), c("Mountain", 18, "Basic Land")]);
  assert.equal(decodeURIComponent(url.split("c=")[1]), "4 Fireblast||18 Mountain");
});

test("comparison: unusual cards, cards most lists play that this one leaves out", () => {
  const rates = [
    { key: "fireblast", name: "Fireblast", lists: 10, copies: 40, total: 10 },
    { key: "lightning bolt", name: "Lightning Bolt", lists: 9, copies: 36, total: 10 },
    { key: "price of progress", name: "Price of Progress", lists: 2, copies: 4, total: 10 },
  ];
  const r = compare([c("Fireblast", 4, "Instant"), c("Price of Progress", 2, "Instant"), c("Mountain", 18, "Basic Land — Mountain")], rates)!;
  assert.deepEqual(r.unusual.map((u) => [u.name, u.share]), [["Price of Progress", 0.2]]);
  assert.deepEqual(r.missing.map((m) => [m.name, m.share, m.avg]), [["Lightning Bolt", 0.9, 4]]);
  assert.equal(r.shared, 4);
  assert.equal(compare([], rates.map((x) => ({ ...x, total: 5 }))), null, "too few lists to compare with");
});
