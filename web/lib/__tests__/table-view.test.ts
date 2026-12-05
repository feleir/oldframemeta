import assert from "node:assert/strict";
import test from "node:test";
import { decodeState, encodeState } from "../builder";
import { GROUP_CODES, groupIn, mergeGroups, readTable, tableBoards, tableHash, tableHref, tableText, UNSORTED } from "../table-view";

const lines = [
  { name: "Goblin Guide", qty: 4, board: "main" as const },
  { name: "Lightning Bolt", qty: 4, board: "main" as const },
  { name: "Mountain", qty: 16, board: "main" as const },
  { name: "Fireblast", qty: 4, board: "main" as const },
  { name: "Pyroblast", qty: 3, board: "side" as const },
];
const types: Record<string, string> = {
  "Goblin Guide": "Creature — Goblin Scout",
  "Lightning Bolt": "Instant",
  Mountain: "Basic Land — Mountain",
  Fireblast: "Instant",
};

test("tableHash carries the title and the main deck's groups, and the builder still reads the list", () => {
  const h = tableHash({ arch: "burn", format: "premodern", deck: 12, name: "Burn by Ana", lines }, (n) => types[n]);
  assert.match(h, /^name=Burn\+by\+Ana&g=CILI&/);
  assert.ok(h.endsWith("&e=1"));
  const t = readTable(`#${h}`)!;
  assert.equal(t.name, "Burn by Ana");
  assert.deepEqual(t.groups, ["Creatures", "Instants", "Lands", "Instants"]);
  assert.equal(t.state.deck, 12);
  assert.equal(t.state.arch, "burn");
  // The builder ignores the two keys: the same deck as the plain fragment.
  assert.equal(encodeState(decodeState(h)!), encodeState({ arch: "burn", format: "premodern", deck: 12, lines }));
});

test("the same card twice in a board is one line, so `g` lines up with the decoded list", () => {
  const dup = [...lines.slice(0, 2), { name: "goblin guide", qty: 1, board: "main" as const }, ...lines.slice(2)];
  const t = readTable(tableHash({ arch: null, format: "premodern", deck: null, lines: dup }, (n) => types[n] ?? types["Goblin Guide"]))!;
  assert.equal(t.state.lines.filter((l) => l.board === "main").length, 4);
  assert.deepEqual(t.groups, ["Creatures", "Instants", "Lands", "Instants"]);
  assert.equal(t.state.lines[0].qty, 5);
});

test("a `g` that doesn't fit the list is dropped whole; no list, no table", () => {
  const h = encodeState({ arch: null, format: "oldschool", deck: null, lines });
  assert.deepEqual(readTable(`g=CI&${h}`)!.groups, [null, null, null, null]);
  assert.equal(readTable("name=x")?.state ?? null, null);
  assert.equal(readTable(""), null);
  assert.equal(readTable(`g=CILI&${h}`)!.state.format, "oldschool");
});

test("tableHref: a saved deck's fragment with its name in front", () => {
  const h = encodeState({ arch: null, format: "premodern", deck: null, lines });
  const href = tableHref(`#${h}`, "Burn & co");
  assert.ok(href.startsWith("/table#name=Burn+%26+co&d="));
  assert.equal(readTable(href.slice("/table".length))!.name, "Burn & co");
  assert.equal(tableHref(h), `/table#${h}`);
});

test("tableBoards: main deck by type in the usual order, sideboard, totals", () => {
  const b = tableBoards(lines, (n) => groupIn(mergeGroups({}, Object.entries(types).map(([name, type_line]) => ({ name, type_line }))), n));
  assert.deepEqual(
    b.main.map((g) => [g.group, g.count, g.cards.map((c) => c.name)]),
    [
      ["Creatures", 4, ["Goblin Guide"]],
      ["Instants", 8, ["Lightning Bolt", "Fireblast"]],
      ["Lands", 16, ["Mountain"]],
    ],
  );
  assert.deepEqual(b.side, [{ name: "Pyroblast", qty: 3 }]);
  assert.equal(b.mainCount, 28);
  assert.equal(b.sideCount, 3);
  assert.equal(b.unknown, 0);
});

test("tableBoards: unknown types go to Other, or all to one group when none is known; basics are lands anyway", () => {
  const some = tableBoards(lines, (n) => (n === "Goblin Guide" ? "Creatures" : null));
  assert.deepEqual(
    some.main.map((g) => g.group),
    ["Creatures", "Lands", "Other"],
  );
  assert.equal(some.unknown, 2);
  const none = tableBoards(lines.filter((l) => l.name !== "Mountain"), () => null);
  assert.deepEqual(
    none.main.map((g) => [g.group, g.count]),
    [[UNSORTED, 12]],
  );
  const empty = tableBoards([], () => null);
  assert.deepEqual([empty.main, empty.mainCount, empty.sideCount], [[], 0, 0]);
});

test("tableText: the list as the deck page copies it", () => {
  assert.equal(tableText(lines), "4 Goblin Guide\n4 Lightning Bolt\n16 Mountain\n4 Fireblast\n\nSideboard\n3 Pyroblast");
});

test("mergeGroups: by name key (and a split card's first half), newest last, capped, unchanged when nothing is new", () => {
  const a = mergeGroups({}, [{ name: "Fire // Ice", type_line: "Instant // Instant" }, { name: "Æther Flash", type_line: "Enchantment" }, { name: "x", type_line: null }]);
  assert.deepEqual(a, { "fire // ice": "I", fire: "I", "aether flash": "E" });
  assert.equal(mergeGroups(a, [{ name: "Fire", type_line: "Instant" }]), a);
  const b = mergeGroups(a, [{ name: "Ball Lightning", type_line: "Creature — Elemental" }], 2);
  assert.deepEqual(Object.keys(b), ["aether flash", "ball lightning"]);
  assert.equal(groupIn(b, "Ball Lightning"), "Creatures");
  assert.equal(groupIn(b, "Nope"), null);
  assert.equal(Object.values(GROUP_CODES).length, new Set(Object.values(GROUP_CODES)).size);
});
