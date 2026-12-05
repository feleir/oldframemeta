import assert from "node:assert/strict";
import test from "node:test";
import {
  archColours,
  archTags,
  cheaperSwaps,
  costColours,
  fieldArchetypes,
  flexSlots,
  listHate,
  castableWith,
  deckColours,
  missingColours,
  seedArchetype,
  seedOrder,
  seedCopies,
  sideboardPlan,
  swapData,
  SWAP_MIN_LISTS,
  type FieldArch,
} from "../builder-advice";
import { decodeState, encodeState, type Line } from "../builder";
import { cardData as card } from "./helpers/cards";

const cards = new Map(
  [
    card("bolt", "Lightning Bolt", "Instant", { mana_cost: "{R}", price: 2 }),
    card("pop", "Price of Progress", "Instant", { mana_cost: "{1}{R}", price: 20 }),
    card("blast", "Fireblast", "Instant", { mana_cost: "{4}{R}{R}", price: 3 }),
    card("guide", "Goblin Guide", "Creature — Goblin", { mana_cost: "{R}", price: 1 }),
    card("chain", "Chain Lightning", "Sorcery", { mana_cost: "{R}", price: 8 }),
    card("mtn", "Mountain", "Basic Land — Mountain", { price: 0.1 }),
    card("hydro", "Hydroblast", "Instant", { mana_cost: "{U}", price: 1 }),
    card("rebl", "Red Elemental Blast", "Instant", { mana_cost: "{R}", price: 1 }),
    card("pyro", "Pyroblast", "Instant", { mana_cost: "{R}", price: 3 }),
    card("cop", "Circle of Protection: Red", "Enchantment", { mana_cost: "{1}{W}", price: 1 }),
    card("lotus", "Black Lotus", "Artifact", { legality: "restricted" }),
    card("ring", "Barbarian Ring", "Land", { price: 1 }),
  ].map((c) => [c.key, c]),
);
const line = (key: string, qty: number, board: "main" | "side" = "main"): Line => ({ key, name: cards.get(key)?.name ?? key, board, qty });

test("flex slots: cards in 25–85% of the lists this main deck does not play, most played first, with the recent tag", () => {
  const data = {
    lists: 20,
    main: [
      { key: "bolt", lists: 20, copies: 80 }, // core: not a flex slot
      { key: "chain", lists: 16, copies: 60 }, // 80%: flex, not played here
      { key: "blast", lists: 10, copies: 30 }, // 50%: flex, played here
      { key: "guide", lists: 5, copies: 10 }, // 25%: flex
      { key: "pop", lists: 4, copies: 8 }, // 20%: unusual, not flex
      { key: "mtn", lists: 12, copies: 120 }, // basics never
    ],
    rising: ["guide"],
  };
  const lines = [line("bolt", 4), line("blast", 3), line("chain", 4, "side")];
  const slots = flexSlots(lines, data, cards);
  assert.deepEqual(
    slots.map((s) => [s.name, s.lists, s.usual, s.rising]),
    [
      ["Chain Lightning", 16, 4, false],
      ["Goblin Guide", 5, 2, true],
    ],
  );
  assert.equal(slots[0].share, 0.8);
  assert.deepEqual(
    flexSlots(lines, data, cards, new Set(["chain"])).map((s) => s.key),
    ["guide"],
  );
  assert.deepEqual(flexSlots(lines, { ...data, lists: 0 }, cards), []);
});

test("swap data: the cheaper cards over-represented in the lists without a dear card", () => {
  // 30 lists: 18 with Price of Progress (and Bolt), 12 without, which play Fireblast instead; Goblin Guide everywhere.
  const rows: { lid: number; key: string; qty: number }[] = [];
  for (let lid = 1; lid <= 30; lid++) {
    rows.push({ lid, key: "bolt", qty: 4 }, { lid, key: "guide", qty: 4 }, { lid, key: "mtn", qty: 18 });
    if (lid <= 18) rows.push({ lid, key: "pop", qty: 3 });
    else rows.push({ lid, key: "blast", qty: 4 }, { lid, key: "ring", qty: 2 });
  }
  const out = swapData(rows, cards);
  const pop = out.find((s) => s.key === "pop")!;
  assert.equal(pop.with, 18);
  assert.equal(pop.without, 12);
  assert.deepEqual(pop.alts, [{ key: "blast", lists: 12, withLists: 0, usual: 4 }]); // not Barbarian Ring: a land for a spell
  // Fireblast is cheaper than nothing over-represented without it (Price of Progress is dearer): no alternative.
  assert.deepEqual(out.find((s) => s.key === "blast")!.alts, []);
  // Played in every list: nothing to compare, kept with its counts.
  assert.deepEqual(out.find((s) => s.key === "bolt"), { key: "bolt", with: 30, without: 0, alts: [] });
  // Basics are never a dear card.
  assert.equal(out.some((s) => s.key === "mtn"), false);
  assert.ok(SWAP_MIN_LISTS >= 10);
  // Too few lists without it (as with 3 Stiflenought lists without Phyrexian Dreadnought): no alternatives offered.
  const few = rows.filter((r) => r.lid <= 18 || r.lid > 26); // 18 with, 4 without
  assert.deepEqual(swapData(few, cards).find((s) => s.key === "pop")!.alts, []);
});

test("cheaper swaps: the dearest lines, priced alternatives not already in the deck, the saving for the same copies", () => {
  const data = {
    lists: 10,
    main: [
      { key: "pop", lists: 6, copies: 18 },
      { key: "chain", lists: 9, copies: 36 },
      { key: "blast", lists: 4, copies: 16 },
    ],
    swaps: [
      { key: "pop", with: 6, without: 4, alts: [{ key: "blast", lists: 4, withLists: 0, usual: 4 }, { key: "bolt", lists: 3, withLists: 1, usual: 4 }] },
      { key: "chain", with: 9, without: 1, alts: [] },
    ],
  };
  const lines = [line("pop", 3), line("chain", 4), line("bolt", 4), line("mtn", 20)];
  const { ideas: s, skipped } = cheaperSwaps(lines, cards, data, new Set(), 5);
  assert.deepEqual(
    s.map((x) => [x.name, x.cost]),
    [
      ["Price of Progress", 60], // has an alternative: first
      ["Chain Lightning", 32],
      ["Lightning Bolt", 8],
    ],
  );
  assert.deepEqual(
    s[0].alts.map((a) => [a.name, a.saving, a.owned]),
    [["Fireblast", 51, false]], // Bolt is already in the deck
  );
  assert.deepEqual(s[0].alts[0].drops, []); // a spell for a spell: the sources stay
  assert.equal(s[0].thin, true); // 4 lists without it
  assert.equal(s[1].without, 1);
  // A card the swaps do not cover reads its lists from the rates.
  assert.equal(s[2].with, 0);
  assert.equal(s[2].without, 10);
  assert.deepEqual(skipped, { owned: 0, kept: [] });
  assert.equal(cheaperSwaps(lines, cards, data, new Set(), 1).ideas.length, 1);
});

test("cheaper swaps: owned cards skipped, ranked by what they cut from still to buy, an owned alternative costs nothing", () => {
  const data = {
    lists: 10,
    main: [
      { key: "pop", lists: 6, copies: 18 },
      { key: "chain", lists: 9, copies: 36 },
      { key: "blast", lists: 4, copies: 16 },
      { key: "guide", lists: 5, copies: 20 },
    ],
    swaps: [
      { key: "pop", with: 6, without: 4, alts: [{ key: "blast", lists: 4, withLists: 0, usual: 4 }] },
      { key: "chain", with: 5, without: 5, alts: [{ key: "guide", lists: 5, withLists: 0, usual: 4 }] },
    ],
  };
  const lines = [line("pop", 3), line("chain", 4), line("mtn", 20)];
  // Price of Progress ticked as owned: not offered, and Chain Lightning leads.
  const owned = cheaperSwaps(lines, cards, data, new Set(["pop"]));
  assert.deepEqual(
    owned.ideas.map((x) => x.name),
    ["Chain Lightning"],
  );
  assert.equal(owned.skipped.owned, 1);
  // Goblin Guide owned: swapping Chain Lightning for it cuts the whole 32 from still to buy; Fireblast's 51 still leads.
  const alt = cheaperSwaps(lines, cards, data, new Set(["guide"]));
  assert.deepEqual(
    alt.ideas.map((x) => [x.name, x.alts[0].saving, x.alts[0].owned]),
    [
      ["Price of Progress", 51, false],
      ["Chain Lightning", 32, true],
    ],
  );
  // With Fireblast owned too, Price of Progress's swap cuts the whole 60.
  assert.equal(cheaperSwaps(lines, cards, data, new Set(["guide", "blast"])).ideas[0].alts[0].saving, 60);
});

test("cheaper swaps: never a restricted card or Power, never an unusual pick, and the colour sources a swap lowers", () => {
  const more = new Map(cards);
  for (const c of [
    card("mire", "Bloodstained Mire", "Land", { price: 30 }),
    card("factory", "Mishra's Factory", "Artifact Land", { price: 2 }),
    card("vandal", "Goblin Vandal", "Creature — Goblin Rogue", { mana_cost: "{R}", price: 0.5 }),
    card("wrath", "Wrath of God", "Sorcery", { mana_cost: "{2}{W}{W}", price: 5 }),
    card("lotusp", "Black Lotus", "Artifact", { legality: "restricted", price: 20000 }),
    card("diamond", "Mox Diamond", "Artifact", { price: 400 }),
  ])
    more.set(c.key, c);
  const data = {
    lists: 40,
    main: [
      { key: "mire", lists: 20, copies: 80 },
      { key: "factory", lists: 20, copies: 60 },
      { key: "pop", lists: 30, copies: 90 },
      { key: "vandal", lists: 5, copies: 10 }, // 12.5%: an unusual pick
      { key: "wrath", lists: 20, copies: 60 },
    ],
    swaps: [
      { key: "lotusp", with: 30, without: 10, alts: [{ key: "wrath", lists: 6, withLists: 2, usual: 3 }] },
      { key: "diamond", with: 30, without: 10, alts: [{ key: "wrath", lists: 6, withLists: 2, usual: 3 }] },
      { key: "mire", with: 20, without: 20, alts: [{ key: "factory", lists: 15, withLists: 5, usual: 3 }] },
      { key: "pop", with: 30, without: 10, alts: [{ key: "vandal", lists: 6, withLists: 1, usual: 2 }] },
    ],
  };
  const lines = [line("mire", 4), line("pop", 4), line("blast", 4), line("mtn", 18)];
  const power = cheaperSwaps([line("lotusp", 1), line("diamond", 4), ...lines], more, data);
  assert.deepEqual(power.skipped.kept, ["Black Lotus", "Mox Diamond"]);
  assert.equal(power.ideas.some((i) => i.key === "lotusp" || i.key === "diamond"), false);
  const { ideas } = cheaperSwaps(lines, more, data);
  const mire = ideas.find((i) => i.key === "mire")!;
  assert.deepEqual(
    mire.alts.map((a) => [a.name, a.drops]),
    [["Mishra's Factory", [{ colour: "R", from: 22, to: 18 }]]], // B is not asked for: not said
  );
  // Goblin Vandal is in 5 of 40 lists: the Staples check's unusual pick, never offered.
  assert.deepEqual(ideas.find((i) => i.key === "pop")!.alts, []);
});

test("cheaper swaps: never a banned or not-legal alternative; a restricted one only for a single copy", () => {
  const more = new Map(cards);
  for (const c of [
    card("mind", "Mind Twist", "Sorcery", { mana_cost: "{X}{B}", price: 1, legality: "banned" }),
    card("drain", "Mana Drain", "Instant", { mana_cost: "{U}{U}", price: 2, legality: "not_legal" }),
    card("unk", "Mystery Card", "Instant", { price: 1, legality: null }),
    card("recall", "Brainstorm Restricted", "Instant", { mana_cost: "{U}", price: 3, legality: "restricted" }),
    card("dear", "Dear Card", "Instant", { mana_cost: "{U}", price: 50 }),
    card("dear1", "Dear One-of", "Instant", { mana_cost: "{U}", price: 50 }),
  ])
    more.set(c.key, c);
  const alts = ["mind", "drain", "unk", "recall"].map((key) => ({ key, lists: 8, withLists: 0, usual: 1 }));
  const data = {
    lists: 20,
    main: ["mind", "drain", "unk", "recall"].map((key) => ({ key, lists: 8, copies: 8 })),
    swaps: [
      { key: "dear", with: 10, without: 10, alts },
      { key: "dear1", with: 10, without: 10, alts },
    ],
  };
  const { ideas } = cheaperSwaps([line("dear", 4), line("dear1", 1)], more, data);
  assert.deepEqual(ideas.find((i) => i.key === "dear")!.alts, []);
  assert.deepEqual(
    ideas.find((i) => i.key === "dear1")!.alts.map((a) => a.name),
    ["Brainstorm Restricted"],
  );
});

test("colours and hate tags of an archetype from its card rates", () => {
  assert.equal(costColours("{2}{U}{U}"), "U");
  assert.equal(costColours("{W/U}{B}"), "WUB");
  assert.equal(costColours(null), "");
  const rates = [
    { key: "bolt", name: "Lightning Bolt", type_line: "Instant", mana_cost: "{R}", lists: 10, copies: 40 },
    { key: "cop", name: "Circle of Protection: Red", type_line: "Enchantment", mana_cost: "{1}{W}", lists: 2, copies: 2 }, // a splash
    { key: "guide", name: "Goblin Guide", type_line: "Creature — Goblin", mana_cost: "{R}", lists: 10, copies: 40 },
  ];
  assert.equal(archColours(rates, 10, "inclusion"), "R");
  assert.equal(archColours(rates, 10, "copies"), "R");
  assert.equal(archColours(rates, 0, "copies"), "");
  assert.deepEqual(archTags(rates, 10, "inclusion"), ["red"]);
});

test("the field's top archetypes leave out the archetype itself and unclassified decks", () => {
  const archs = [
    { id: 1, slug: "burn", name: "Burn" },
    { id: 2, slug: "stifle", name: "Stiflenought" },
    { id: 3, slug: "elves", name: "Elves" },
    { id: null, slug: "unclassified", name: "Unclassified" },
  ];
  const counts = [
    { aid: 1, n: 30 },
    { aid: 2, n: 20 },
    { aid: 3, n: 20 },
    { aid: null, n: 30 },
  ];
  const f = fieldArchetypes(counts, 1, archs, 6);
  assert.equal(f.total, 100);
  assert.deepEqual(
    f.top.map((a) => [a.slug, a.share]),
    [
      ["elves", 0.2],
      ["stifle", 0.2],
    ],
  );
  assert.equal(fieldArchetypes(counts, 1, archs, 1).top.length, 1);
});

const field = (slug: string, tags: FieldArch["tags"]): FieldArch => ({ slug, name: slug, decks: 10, share: 0.1, lists: 10, tags });

test("sideboard plan: per archetype, the hosers aimed at it the lists sideboard and those this sideboard has", () => {
  const data = {
    side: [
      { key: "pyro", lists: 12, copies: 30 },
      { key: "rebl", lists: 4, copies: 8 },
    ],
    field: { archetypes: [field("stifle", ["blue"]), field("elves", ["green"])] },
  };
  const lines = [line("pyro", 2, "side"), line("cop", 2, "side")];
  const [blue, green] = sideboardPlan(lines, data, cards);
  assert.deepEqual(blue.aimed, ["Blue hate"]);
  assert.deepEqual(
    blue.cards.map((c) => [c.name, c.lists, c.usual, c.here]),
    [
      ["Pyroblast", 12, 3, 2],
      ["Red Elemental Blast", 4, 2, 0],
    ],
  );
  assert.deepEqual(green.cards, []);
  // A hoser no list sideboards still shows when this sideboard has it.
  const [red] = sideboardPlan(lines, { ...data, field: { archetypes: [field("burn", ["red"])] } }, cards);
  assert.deepEqual(
    red.cards.map((c) => [c.name, c.key, c.here]),
    [["Circle of Protection: Red", null, 2]],
  );
});

test("the field's hate against the list: its own colours and traits", () => {
  const lines = [line("bolt", 4), line("blast", 4), line("cop", 1), line("mtn", 20)];
  const uses = [
    { tag: "red" as const, name: null, side: 30, main: 0, any: 30 },
    { tag: "red" as const, name: "Hydroblast", side: 30, main: 0, any: 30 },
    { tag: "white" as const, name: null, side: 5, main: 0, any: 5 },
  ];
  const h = listHate(lines, cards, { lists: 100, uses });
  assert.deepEqual(h.tags, ["red"]); // one white card is no white deck
  assert.equal(h.rows.length, 1);
  assert.equal(h.rows[0].any, 0.3);
  assert.deepEqual(listHate([], cards, { lists: 100, uses }).rows, []);
});

test("a blank start from a card: its copies, its archetype, its seed kept in the link", () => {
  assert.equal(seedCopies(cards.get("bolt")!), 4);
  assert.equal(seedCopies(cards.get("lotus")!), 1);
  const uses = [
    { aid: null, lists: 300, main: 50, side: 0 },
    { aid: 7, lists: 40, main: 10, side: 0 },
    { aid: 8, lists: 20, main: 10, side: 0 },
    { aid: 9, lists: 100, main: 0, side: 0 },
  ];
  assert.deepEqual(seedArchetype(uses, new Set([7, 8, 9]))?.use.aid, 8); // the larger share main-decking it
  assert.equal(seedArchetype(uses, new Set([7, 8, 9]))?.board, "main");
  assert.equal(seedArchetype(uses, new Set([9])), null);
  // Exalted Angel: Parallax Replenish sideboards it in many lists, a smaller deck main-decks it. Main-deck use wins.
  const angel = [
    { aid: 1, lists: 188, main: 0, side: 60 }, // Parallax Replenish
    { aid: 2, lists: 30, main: 12, side: 0 }, // a white deck
    { aid: 3, lists: 4, main: 3, side: 0 }, // too few lists: behind any archetype with MIN_LISTS
  ];
  assert.deepEqual(seedOrder(angel, new Set([1, 2, 3])).map((o) => [o.use.aid, o.board]), [
    [2, "main"],
    [3, "main"],
    [1, "side"],
  ]);
  // No archetype main-decks it: the sideboard of the one sideboarding it in the largest share.
  const side = [
    { aid: 1, lists: 188, main: 0, side: 60 },
    { aid: 4, lists: 50, main: 0, side: 30 },
  ];
  assert.deepEqual(seedArchetype(side, new Set([1, 4])), { use: side[1], board: "side" });
  const h = encodeState({ arch: "burn", format: "premodern", deck: null, seed: "Pyrostatic Pillar", lines: [{ name: "Pyrostatic Pillar", qty: 4, board: "main" }] });
  assert.match(h, /seed=Pyrostatic\+Pillar/);
  assert.equal(decodeState(h)?.seed, "Pyrostatic Pillar");
});

test("castable colours: a cost against the colours a list makes", () => {
  assert.equal(castableWith("{1}{R}", "WU"), false);
  assert.equal(castableWith("{1}{R}", "R"), true);
  assert.equal(castableWith("{W/U}", "U"), true); // hybrid: either half
  assert.equal(castableWith("{R/P}", "WU"), true); // Phyrexian: life instead
  assert.equal(castableWith("{2/W}", "U"), true);
  assert.equal(castableWith("{3}", ""), true);
  assert.equal(castableWith(null, "W"), true);
  assert.equal(missingColours("{1}{R}{G}", "WUG"), "R");
  assert.equal(missingColours("{U}", "WU"), "");
});

test("sideboard plan: hosers a white-blue deck cannot cast are left out, or flagged and sunk when already in its sideboard", () => {
  const wu = new Map(cards);
  for (const c of [
    card("strand", "Flooded Strand", "Land", { price: 20 }),
    card("plains", "Plains", "Basic Land — Plains", { price: 0.1 }),
    card("island", "Island", "Basic Land — Island", { price: 0.1 }),
  ])
    wu.set(c.key, c);
  const data = {
    side: [
      { key: "hydro", lists: 14, copies: 30 },
      { key: "rebl", lists: 12, copies: 24 },
      { key: "pyro", lists: 9, copies: 18 },
    ],
    field: { archetypes: [field("stifle", ["blue"])] },
  };
  const main = [line("strand", 4), line("plains", 8), line("island", 10)];
  assert.equal(deckColours(main, wu), "WU");
  const [blue] = sideboardPlan(main, data, wu);
  assert.deepEqual(blue.cards, []); // Hydroblast is no blue hate; both red blasts are outside W/U
  assert.deepEqual(blue.offColour, ["Red Elemental Blast", "Pyroblast"]);
  // Already in the sideboard: kept, flagged with the colour it lacks.
  const [mine] = sideboardPlan([...main, line("pyro", 2, "side")], data, wu);
  assert.deepEqual(
    mine.cards.map((c) => [c.name, c.here, c.offColour]),
    [["Pyroblast", 2, "R"]],
  );
  assert.deepEqual(mine.offColour, ["Red Elemental Blast"]);
});
