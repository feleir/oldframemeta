// The builder's starts and helpers added with the paste box, the sample hand and the key-cards link (lib/builder.ts).
import assert from "node:assert/strict";
import test from "node:test";
import { altCostCards, altCostText, isCatchAll, keyCardsSearch, pastedLines, type Line } from "../builder";
import { cardData as card } from "./helpers/cards";

test("isCatchAll: Rogue, Tribal, Other and '… - Other' are not decks to start from", () => {
  for (const n of ["Rogue", "Tribal", "Survival - Other", "Other", "Unclassified", " rogue "]) assert.ok(isCatchAll(n), n);
  for (const n of ["Burn", "Goblins", "Survival Madness", "Elves", "Otherworldly Journey"]) assert.ok(!isCatchAll(n), n);
});

test("pastedLines: MTGO and Arena exports with a sideboard; unreadable lines reported", () => {
  const mtgo = pastedLines("4 Lightning Bolt\n4 Fireblast\n20 Mountain\n16 Chain Lightning\n16 Price of Progress\n\n3 Pyroblast\n");
  assert.deepEqual(mtgo.lines.slice(0, 2), [
    { name: "Lightning Bolt", qty: 4, board: "main" },
    { name: "Fireblast", qty: 4, board: "main" },
  ]);
  assert.deepEqual(mtgo.lines[mtgo.lines.length - 1], { name: "Pyroblast", qty: 3, board: "side" });
  const arena = pastedLines("Deck\n4 Lightning Bolt (M10) 146\n2 Mountain (ANA) 60\n\nSideboard\n2 Pyroblast (ICE) 212\n");
  assert.deepEqual(arena.lines, [
    { name: "Lightning Bolt", qty: 4, board: "main" },
    { name: "Mountain", qty: 2, board: "main" },
    { name: "Pyroblast", qty: 2, board: "side" },
  ]);
  assert.deepEqual(pastedLines("60 cards\n").lines, []);
  assert.deepEqual(pastedLines("4 Bolt\n???\n").skipped, ["???"]);
  const long = pastedLines(Array.from({ length: 200 }, (_, i) => `1 Card ${i}`).join("\n"));
  assert.equal(long.lines.length, 150);
  assert.ok(long.cut);
});

test("altCostCards: the main deck's free spells, counted with their copies", () => {
  const cards = new Map([
    ["blast", card("blast", "Fireblast", "Instant", { cmc: 6 })],
    ["daze", card("daze", "Daze", "Instant", { cmc: 2 })],
    ["bolt", card("bolt", "Lightning Bolt", "Instant", { cmc: 1 })],
  ]);
  const lines: Line[] = [
    { key: "blast", name: "Fireblast", board: "main", qty: 4 },
    { key: "bolt", name: "Lightning Bolt", board: "main", qty: 4 },
    { key: "daze", name: "Daze", board: "side", qty: 2 },
    { key: "raw:Gush", name: "Gush", board: "main", qty: 1 },
  ];
  const alt = altCostCards(lines, cards);
  assert.deepEqual(alt, [
    { name: "Fireblast", qty: 4, cmc: 6 },
    { name: "Gush", qty: 1, cmc: null },
  ]);
  assert.equal(altCostText(alt), "4 Fireblast, 1 Gush");
});

test("keyCardsSearch: the main deck's most-copied known non-land cards, as a deck search link", () => {
  const cards = new Map([
    ["lackey", card("lackey", "Goblin Lackey", "Creature — Goblin", { price: 10 })],
    ["matron", card("matron", "Goblin Matron", "Creature — Goblin", { price: 2 })],
    ["ring", card("ring", "Goblin Ringleader", "Creature — Goblin", { price: 1 })],
    ["port", card("port", "Rishadan Port", "Land", { price: 20 })],
    ["pyro", card("pyro", "Pyroblast", "Instant", { price: 5 })],
  ]);
  const lines: Line[] = [
    { key: "ring", name: "Goblin Ringleader", board: "main", qty: 4 },
    { key: "lackey", name: "Goblin Lackey", board: "main", qty: 4 },
    { key: "matron", name: "Goblin Matron", board: "main", qty: 3 },
    { key: "port", name: "Rishadan Port", board: "main", qty: 4 },
    { key: "pyro", name: "Pyroblast", board: "side", qty: 4 },
    { key: "raw:Goblin Thing", name: "Goblin Thing", board: "main", qty: 4 },
  ];
  const k = keyCardsSearch(lines, cards, "premodern")!;
  assert.deepEqual(k.names, ["Goblin Lackey", "Goblin Ringleader", "Goblin Matron"]);
  assert.equal(k.href, "/decks?card=Goblin+Lackey&card=Goblin+Ringleader&card=Goblin+Matron&board=main");
  assert.match(keyCardsSearch(lines, cards, "oldschool", 1)!.href, /^\/decks\?card=Goblin\+Lackey&board=main&format=oldschool$/);
  assert.equal(keyCardsSearch([], cards, "premodern"), null);
});
