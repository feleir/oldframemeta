import assert from "node:assert/strict";
import { test } from "node:test";
import { foldName } from "../card-names";
import { closestName, nameIndex, prefixDistance, suggestNames } from "../name-match";

const NAMES = ["Swords to Plowshares", "Tradewind Rider", "Lightning Bolt", "Opalescence", "Mishra's Factory", "Aether Vial", "Æther Flash", "Bolt", "Sol Ring"];
const idx = nameIndex(NAMES);

test("folding", () => {
  assert.equal(foldName("Mishra's Factory"), "mishras factory");
  assert.equal(foldName("Æther Flash"), "aether flash");
});

test("prefix first, then a word's start, then anywhere", () => {
  assert.deepEqual(suggestNames(idx, "tradewind"), ["Tradewind Rider"]);
  assert.deepEqual(suggestNames(idx, "bolt").slice(0, 2), ["Bolt", "Lightning Bolt"], "exact before a word's start");
  assert.deepEqual(suggestNames(idx, "plow"), ["Swords to Plowshares"]);
  assert.deepEqual(suggestNames(idx, "lesc"), ["Opalescence"]);
  assert.deepEqual(suggestNames(idx, "bolt light"), ["Lightning Bolt"], "words in any order");
  assert.deepEqual(suggestNames(idx, "mishras"), ["Mishra's Factory"], "apostrophe optional");
  assert.deepEqual(suggestNames(idx, "aether"), ["Aether Vial", "Æther Flash"]);
});

test("typos", () => {
  assert.deepEqual(suggestNames(idx, "tradwind"), ["Tradewind Rider"], "a missing letter");
  assert.deepEqual(suggestNames(idx, "opalesence"), ["Opalescence"]);
  assert.deepEqual(suggestNames(idx, "lihgtning"), ["Lightning Bolt"], "two letters swapped");
  assert.deepEqual(suggestNames(idx, "sol"), ["Sol Ring"], "no typo matching under 4 letters");
  assert.deepEqual(suggestNames(idx, "zzzz"), []);
});

test("given order kept within a tier, and the limit", () => {
  const many = nameIndex(["Island Sanctuary", "Island", "Islandwalk Elf"]);
  assert.deepEqual(suggestNames(many, "island"), ["Island", "Island Sanctuary", "Islandwalk Elf"]);
  assert.equal(suggestNames(many, "isl", 2).length, 2);
});

test("prefix distance ignores the part not typed yet", () => {
  assert.equal(prefixDistance("trade", "tradewind rider"), 0);
  assert.equal(prefixDistance("tradwind", "tradewind rider"), 1);
  assert.equal(prefixDistance("rider", "tradewind rider", 10), 0);
  assert.equal(prefixDistance("xxxxxx", "tradewind", 0, 2), 3);
});

test("closest name", () => {
  assert.equal(closestName(idx, "tradewind"), "Tradewind Rider");
  assert.equal(closestName(idx, "Lightning Bolt"), null, "already a name");
  assert.equal(closestName(idx, "qqqqq"), null);
});
