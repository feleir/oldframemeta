import assert from "node:assert/strict";
import test from "node:test";
import { ALL_HOSERS, HOSERS, LAND_DESTRUCTION, hateRows, hateTags, type MainCard } from "../hate";

const card = (name: string, type_line: string, pct: number, avg = 4): MainCard => ({ name, type_line, pct, avg });

test("hateTags: colours, then what the lists are made of", () => {
  const stifle = [
    card("Phyrexian Dreadnought", "Artifact Creature — Dreadnought", 1),
    card("Stifle", "Instant", 1),
    card("Wasteland", "Land", 1),
    card("Polluted Delta", "Land", 0.9),
  ];
  assert.deepEqual(hateTags("U", stifle), ["blue", "nonbasic"]); // 4 artifact copies is not an artifact deck
  const survival = [card("Survival of the Fittest", "Enchantment", 0.95), ...Array.from({ length: 4 }, (_, i) => card(`Elf ${i}`, "Creature — Elf", 1))];
  assert.deepEqual(hateTags("GR", survival), ["red", "green", "graveyard", "creatures"]);
  assert.deepEqual(hateTags("", []), []);
});

test("hateRows: shares of the other lists, tags nobody plays dropped, most played first", () => {
  const uses = [
    { tag: "blue" as const, name: null, side: 0, main: 0, any: 30 },
    { tag: "blue" as const, name: "Pyroblast", side: 20, main: 2, any: 22 },
    { tag: "blue" as const, name: "Red Elemental Blast", side: 12, main: 0, any: 12 },
    { tag: "graveyard" as const, name: null, side: 0, main: 0, any: 50 },
    { tag: "graveyard" as const, name: "Tormod's Crypt", side: 50, main: 0, any: 50 },
  ];
  const rows = hateRows(["blue", "graveyard", "artifacts"], uses, 100);
  assert.deepEqual(
    rows.map((r) => [r.tag, r.any, r.cards.map((c) => c.name)]),
    [
      ["graveyard", 0.5, ["Tormod's Crypt"]],
      ["blue", 0.3, ["Pyroblast", "Red Elemental Blast"]],
    ],
  );
  assert.deepEqual(rows[1].cards[0], { name: "Pyroblast", side: 0.2, main: 0.02, any: 0.22 });
  assert.deepEqual(hateRows(["blue"], uses, 0), []);
});

test("hoserUseExcept: the other archetypes' counts added up, tags filtered", async () => {
  const { hoserUseExcept } = await import("../hate");
  const rows = [
    { aid: 1, lists: 100, uses: [{ tag: "blue" as const, name: "Pyroblast", side: 30, main: 2, any: 31 }, { tag: "blue" as const, name: null, side: 0, main: 0, any: 40 }] },
    { aid: 2, lists: 50, uses: [{ tag: "blue" as const, name: "Pyroblast", side: 10, main: 0, any: 10 }, { tag: "blue" as const, name: null, side: 0, main: 0, any: 12 }, { tag: "graveyard" as const, name: null, side: 0, main: 0, any: 5 }] },
    { aid: null, lists: 20, uses: [{ tag: "blue" as const, name: null, side: 0, main: 0, any: 3 }] },
  ];
  const r = hoserUseExcept(rows, 1, ["blue"]);
  assert.equal(r.lists, 70);
  assert.deepEqual(r.uses.find((u) => u.name === "Pyroblast"), { tag: "blue", name: "Pyroblast", side: 10, main: 0, any: 10 });
  assert.equal(r.uses.find((u) => u.name === null)!.any, 15);
  assert.equal(r.uses.some((u) => u.tag === "graveyard"), false);
  assert.equal(hoserUseExcept(rows, null).lists, 150); // the unclassified decks' own lists left out
});

test("non-basic land hate includes the land destruction lands, as the builder's Mana check counts them", () => {
  for (const n of LAND_DESTRUCTION) assert.ok(HOSERS.nonbasic.cards.includes(n), n);
  assert.deepEqual(ALL_HOSERS.filter((h) => h.name === "Wasteland"), [{ tag: "nonbasic", name: "Wasteland" }]); // counted once
});

test("hateRows leaves out cards that round to 0% of the other lists", () => {
  const uses = [
    { tag: "nonbasic" as const, name: null, side: 0, main: 0, any: 400 },
    { tag: "nonbasic" as const, name: "Wasteland", side: 10, main: 330, any: 340 },
    { tag: "nonbasic" as const, name: "Blood Moon", side: 4, main: 0, any: 4 }, // 0.4%
  ];
  const rows = hateRows(["nonbasic"], uses, 1000);
  assert.deepEqual(rows[0].cards.map((c) => c.name), ["Wasteland"]);
  assert.equal(rows[0].any, 0.4);
});
