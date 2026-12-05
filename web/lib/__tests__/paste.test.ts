import assert from "node:assert/strict";
import test from "node:test";
import { parsePasted } from "../paste";

test("deck exports: counts, set codes, sideboard markers", () => {
  const p = parsePasted(
    ["Deck", "4 Lightning Bolt (4ED) 208", "4x Fireblast", "Cursed Scroll x2", "1 Wasteland [TMP] *F*", "", "Sideboard", "3 Pyroblast", "SB: 1 Tormod's Crypt"].join("\n"),
  );
  assert.deepEqual(p.cards, [
    { name: "Lightning Bolt", qty: 4, board: "main" },
    { name: "Fireblast", qty: 4, board: "main" },
    { name: "Cursed Scroll", qty: 2, board: "main" },
    { name: "Wasteland", qty: 1, board: "main" },
    { name: "Pyroblast", qty: 3, board: "side" },
    { name: "Tormod's Crypt", qty: 1, board: "side" },
  ]);
  assert.deepEqual(p.skipped, []);
});

test("MTGO: the sideboard follows a blank line once the main deck has 40+ cards", () => {
  const main = Array.from({ length: 15 }, (_, i) => `4 Card ${String.fromCharCode(65 + i)}`);
  const p = parsePasted([...main, "", "2 Pyroblast"].join("\n"));
  assert.equal(p.cards.find((c) => c.name === "Pyroblast")?.board, "side");
  // A blank line between groups of a short main deck is not the sideboard.
  const q = parsePasted("4 Lightning Bolt\n\n4 Mountain");
  assert.deepEqual(q.cards.map((c) => c.board), ["main", "main"]);
});

test("headers and comments are skipped, unreadable lines reported, repeats add up", () => {
  const p = parsePasted("Creatures (12)\n// my notes\n4 Goblin Lackey\n2 Goblin Lackey\nLand Tax\n???\n60 cards");
  assert.deepEqual(p.cards, [
    { name: "Goblin Lackey", qty: 6, board: "main" },
    { name: "Land Tax", qty: 1, board: "main" }, // a card whose name starts like a header
  ]);
  assert.deepEqual(p.skipped, ["???", "60 cards"]);
});

test("a collection has no sideboard and caps copies", () => {
  const p = parsePasted("4 Swords to Plowshares\nSideboard\n2 Swords to Plowshares\n5000 Island", "collection");
  assert.deepEqual(p.cards, [
    { name: "Swords to Plowshares", qty: 6, board: "main" },
    { name: "Island", qty: 999, board: "main" },
  ]);
});

test("split cards keep both halves", () => {
  assert.deepEqual(parsePasted("2 Fire // Ice").cards, [{ name: "Fire // Ice", qty: 2, board: "main" }]);
});

test("a list in sections keeps its blank lines in the main deck", () => {
  const creatures = Array.from({ length: 6 }, (_, i) => `4 Creature ${String.fromCharCode(65 + i)}`);
  const spells = Array.from({ length: 5 }, (_, i) => `4 Spell ${String.fromCharCode(65 + i)}`);
  const p = parsePasted(["Creatures (24)", ...creatures, "", "Spells (20)", ...spells, "", "Lands (18)", "14 Mountain", "4 Wooded Foothills", "", "Sideboard (2)", "2 Pyroblast"].join("\n"));
  assert.equal(p.cards.find((c) => c.name === "Mountain")?.board, "main");
  assert.equal(p.cards.find((c) => c.name === "Pyroblast")?.board, "side");
});

test("a very long line is cut, and read at once", () => {
  const t = Date.now();
  const p = parsePasted(`a${" ".repeat(400_000)}b`, "collection");
  assert.ok(Date.now() - t < 200);
  assert.deepEqual(p.cards, [{ name: "a", qty: 1, board: "main" }]);
});
