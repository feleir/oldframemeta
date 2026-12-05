import assert from "node:assert/strict";
import { test } from "node:test";
import { fold } from "../card-names";
import { archetypesFirst, fieldPlayLabel, matchRank, playLabel, searchArchetypes, searchCards, type FormatCard } from "../search";

const card = (oracle_id: string, name: string, lists: number, of = 1000, legality = "legal"): FormatCard => ({
  oracle_id,
  name,
  mana_cost: null,
  type_line: null,
  image_small: null,
  legality,
  lists,
  of,
});

test("fold drops case, accents and apostrophes", () => {
  assert.equal(fold("Mishra’s Factory"), "mishras factory");
  assert.equal(fold("Jötun Grunt"), "jotun grunt");
  assert.equal(fold("  Fire // Ice "), "fire ice");
});

test("match ranks: exact, prefix, word prefix, words in any order, contains", () => {
  assert.equal(matchRank("Lightning Bolt", "lightning bolt"), 0);
  assert.equal(matchRank("Lightning Bolt", "light"), 1);
  assert.equal(matchRank("Lightning Bolt", "bolt"), 2);
  assert.equal(matchRank("Lightning Bolt", "bolt light"), 2);
  assert.equal(matchRank("Lightning Bolt", "tning"), 3);
  assert.equal(matchRank("Lightning Bolt", "fireblast"), null);
});

test("one hit per card, with its use in each format; played cards before unplayed ones", () => {
  const hits = searchCards("bolt", [
    ["premodern", [card("a", "Lightning Bolt", 300), card("b", "Boltwing Marauder", 0, 1000, "not_legal")]],
    ["oldschool", [card("a", "Lightning Bolt", 50, 100, "legal")]],
  ]);
  // Boltwing Marauder matches better (a prefix) but nobody plays it.
  assert.deepEqual(
    hits.map((h) => [h.name, h.slug, h.formats.map((f) => [f.format, f.share])]),
    [
      ["Lightning Bolt", "lightning-bolt", [["premodern", 0.3], ["oldschool", 0.5]]],
      ["Boltwing Marauder", "boltwing-marauder", [["premodern", 0]]],
    ],
  );
  // An exact name stays first, played or not.
  assert.equal(searchCards("boltwing marauder", [["premodern", [card("a", "Lightning Bolt", 300), card("b", "Boltwing Marauder", 0)]]])[0].name, "Boltwing Marauder");
  assert.equal(searchCards("b", [["premodern", [card("a", "Bolt", 1)]]]).length, 0, "one letter is too short");
});

test("archetypes: best match first, then the format listed first", () => {
  const hits = searchArchetypes("deck", [
    ["oldschool", [{ name: "The Deck", slug: "the-deck" }]],
    ["premodern", [{ name: "Deadguy Red", slug: "deadguy-red" }, { name: "The Deck", slug: "the-deck" }]],
  ]);
  assert.deepEqual(hits.map((h) => `${h.format}:${h.slug}`), ["oldschool:the-deck", "premodern:the-deck"]);
});

test("playLabel: the share and, for the builder, whose lists it is a share of", () => {
  const u = { format: "premodern" as const, legality: "legal", share: 0.04, lists: 120 };
  assert.equal(playLabel(u), "4% of lists");
  assert.equal(fieldPlayLabel(u), "4% of all Premodern lists");
  assert.equal(fieldPlayLabel({ ...u, format: "oldschool", legality: "restricted" }), "4% of all Old School lists · restricted");
  assert.equal(fieldPlayLabel({ ...u, lists: 0 }), "unplayed");
  assert.equal(playLabel({ ...u, legality: "banned" }), "banned");
});

test("goblins: the Goblins archetype above the cards, unplayed Goblins cards last", () => {
  const cards = searchCards("goblins", [
    ["premodern", [card("f", "Goblins of the Flarg", 1), card("k", "Goblin King", 50)]],
    ["oldschool", [card("f", "Goblins of the Flarg", 3, 100), card("m", "Marsh Goblins", 0, 100), card("s", "Scarwood Goblins", 0, 100), card("r", "Raging Goblinslayer", 2, 100)]],
  ]);
  assert.deepEqual(
    cards.map((c) => c.name),
    ["Goblins of the Flarg", "Raging Goblinslayer", "Marsh Goblins", "Scarwood Goblins"],
  );
  const archs = searchArchetypes("goblins", [["premodern", [{ name: "Goblins", slug: "goblins" }]]]);
  assert.equal(archetypesFirst("goblins", cards, archs), true);
  assert.equal(archetypesFirst("goblin", searchCards("goblin", [["premodern", [card("k", "Goblin King", 50)]]]), archs), true, "a prefix of the archetype");
  // A card that matches better than any archetype keeps the cards first.
  const bolt = searchCards("burning wish", [["premodern", [card("w", "Burning Wish", 5)]]]);
  assert.equal(archetypesFirst("burning wish", bolt, searchArchetypes("burning wish", [["premodern", [{ name: "Burn", slug: "burn" }]]])), false);
  const deck = searchArchetypes("deck", [["oldschool", [{ name: "The Deck", slug: "the-deck" }]]]);
  assert.equal(archetypesFirst("deck", [], deck), false, "a word inside the name is not enough");
});
