import assert from "node:assert/strict";
import test from "node:test";
import {
  addCopies,
  colourGaps,
  counts,
  decodeLines,
  decodeState,
  dist,
  encodeLines,
  encodeState,
  hashInPath,
  legality,
  listStats,
  manaCheck,
  moveBoard,
  adviceCount,
  barSummary,
  ownedTally,
  problemCount,
  stillNeeded,
  priceCheck,
  readLink,
  staples,
  type BuildState,
  type Line,
} from "../builder";
import { cardData as card } from "./helpers/cards";

const cards = new Map(
  [
    card("bolt", "Lightning Bolt", "Instant", { mana_cost: "{R}", cmc: 1, price: 2 }),
    card("blast", "Fireblast", "Instant", { mana_cost: "{4}{R}{R}", cmc: 6, price: 5 }),
    card("mtn", "Mountain", "Basic Land — Mountain", { price: 0.1 }),
    card("pyro", "Pyroblast", "Instant", { mana_cost: "{R}", cmc: 1, price: 1 }),
    card("odd", "Odd Choice", "Creature — Goblin", { mana_cost: "{1}{R}", cmc: 2, price: null }),
    card("squee", "Squee, Goblin Nabob", "Legendary Creature — Goblin", { cmc: 3, legality: "banned" }),
    card("lotus", "Black Lotus", "Artifact", { legality: "restricted", cmc: 0 }),
  ].map((c) => [c.key, c]),
);
const line = (key: string, qty: number, board: "main" | "side" = "main"): Line => ({ key, name: cards.get(key)?.name ?? key, board, qty });

test("lines round-trip through the d and s values, names with commas, apostrophes, ! and split cards included", () => {
  const lines = [
    { name: "Lightning Bolt", qty: 4, board: "main" as const },
    { name: "Squee, Goblin Nabob", qty: 1, board: "main" as const },
    { name: "Fire // Ice", qty: 2, board: "main" as const },
    { name: "Gaea's Cradle", qty: 1, board: "main" as const },
    { name: "Lim-Dûl's Vault", qty: 1, board: "main" as const },
    { name: "Pyroblast", qty: 3, board: "side" as const },
    { name: "Ach! Hans, Run!", qty: 1, board: "side" as const },
  ];
  const d = encodeLines(lines, "main");
  const s = encodeLines(lines, "side");
  assert.ok(!/[ |!'()*]/.test(d + s), d + s); // nothing an app drops from a link's end or reads as its end
  assert.ok(d.startsWith("4+Lightning+Bolt~"), d);
  assert.equal(s, "3+Pyroblast~1+Ach%21+Hans%2C+Run%21");
  assert.deepEqual(decodeLines(d, s), lines);
});

test("decodeLines adds up repeats, caps copies and drops what it cannot read; old links' d holds the sideboard after a |", () => {
  assert.deepEqual(decodeLines("2+Lightning+Bolt~2+lightning+bolt~x~150+Mountain~0+Fireblast|%E0%A4%A"), [
    { name: "Lightning Bolt", qty: 4, board: "main" },
    { name: "Mountain", qty: 99, board: "main" },
  ]);
  assert.deepEqual(decodeLines("4+Lightning+Bolt|2+Pyroblast"), [
    { name: "Lightning Bolt", qty: 4, board: "main" },
    { name: "Pyroblast", qty: 2, board: "side" },
  ]);
  assert.deepEqual(decodeLines(""), []);
});

test("a link survives what apps do to it: %7C and %7E, encoded twice, &amp;, the whole fragment encoded", () => {
  const s: BuildState = {
    arch: "burn",
    from: "2026-08",
    to: "2026-10",
    format: "premodern",
    deck: 7,
    lines: [
      { name: "Lightning Bolt", qty: 4, board: "main" },
      { name: "Fire // Ice", qty: 2, board: "main" },
      { name: "Circle of Protection: Red", qty: 1, board: "main" },
      { name: "Pyroblast", qty: 2, board: "side" },
      { name: "Tormod's Crypt", qty: 2, board: "side" },
    ],
  };
  const h = encodeState(s);
  const want = decodeState(h);
  assert.deepEqual(want?.lines, s.lines);
  const variants = {
    tildeEncoded: h.replace(/~/g, "%7E"),
    encodedTwice: h.replace(/%/g, "%25"),
    ampEntity: h.replace(/&/g, "&amp;"),
    wholeEncoded: encodeURIComponent(h),
    wholeEncodedTwice: encodeURIComponent(encodeURIComponent(h)),
    withSpaces: ` ${h} `,
  };
  for (const [k, v] of Object.entries(variants)) assert.deepEqual(decodeState(`#${v}`), want, k);
  // An old link: the sideboard after "|", the "|" encoded by an app.
  const old = "#arch=burn&d=4+Lightning+Bolt~2+Fire+%2F%2F+Ice%7C2+Pyroblast";
  assert.deepEqual(decodeState(old)?.lines, [
    { name: "Lightning Bolt", qty: 4, board: "main" },
    { name: "Fire // Ice", qty: 2, board: "main" },
    { name: "Pyroblast", qty: 2, board: "side" },
  ]);
  // A sideboard alone is a deck too.
  const sideOnly = encodeState({ ...s, lines: [{ name: "Pyroblast", qty: 2, board: "side" }] });
  assert.deepEqual(decodeState(sideOnly)?.lines, [{ name: "Pyroblast", qty: 2, board: "side" }]);
});

test("the state round-trips through the fragment with its base and format", () => {
  const s: BuildState = {
    arch: "burn",
    from: "2026-08",
    to: "2026-10",
    minPlayers: 32,
    platform: "paper",
    top8: true,
    region: "Spain",
    rules: undefined,
    format: "oldschool",
    deck: 123,
    lines: [
      { name: "Lightning Bolt", qty: 4, board: "main" },
      { name: "Pyroblast", qty: 2, board: "side" },
    ],
  };
  const h = encodeState(s);
  assert.match(h, /^arch=burn&from=2026-08&to=2026-10&minPlayers=32&platform=paper&top8=1&region=Spain&format=oldschool&deck=123&d=4\+Lightning\+Bolt&s=2\+Pyroblast&e=1$/);
  assert.deepEqual(decodeState(`#${h}`), s);
  assert.equal(decodeState("#arch=burn"), null); // no deck in it
  assert.equal(decodeState(""), null);
  // Lines at 0 copies stay out of the link.
  assert.equal(encodeState({ ...s, lines: [{ name: "Lightning Bolt", qty: 0, board: "main" }] }).includes("d="), false);
  // Junk in the filters is dropped, not trusted.
  const j = decodeState("#arch=burn&from=26&minPlayers=-4&platform=moon&d=1+Mountain");
  assert.deepEqual([j?.from, j?.minPlayers, j?.platform, j?.format], [undefined, undefined, undefined, "premodern"]);
  assert.equal(decodeState("#rules=made-up&d=1+Mountain")?.rules, undefined, "rule sets are checked against RULESETS");
  assert.equal(decodeState("#rules=xpoint&d=1+Mountain")?.rules, "xpoint");
});

// A full 60 + 15, the shape the end-of-link checks are about.
const full: BuildState = {
  arch: "burn",
  format: "premodern",
  deck: null,
  lines: [
    { name: "Lightning Bolt", qty: 4, board: "main" },
    { name: "Mountain", qty: 20, board: "main" },
    { name: "Fireblast", qty: 4, board: "main" },
    { name: "Ball Lightning", qty: 32, board: "main" },
    { name: "Pyroblast", qty: 4, board: "side" },
    { name: "Ach! Hans, Run!", qty: 11, board: "side" },
  ],
};

test("punctuation pasted after a link is not part of the last card's name; a name's own ! (%21) stays", () => {
  const h = encodeState(full);
  assert.ok(h.endsWith("&e=1"), h);
  for (const tail of [".", ")", ",", ";", ":", "!", "?", "]", "'", '"', ">", "}", "*", ").", "%22", "%3E", "%29", "%27", " ", "%20", '".'])
    assert.deepEqual(readLink(`#${h}${tail}`), readLink(h), JSON.stringify(tail));
  assert.deepEqual(readLink(h)?.state.lines, full.lines);
  // An old link (no e=1, no s=) ending in a card: "Humility." is Humility.
  const old = "#arch=burn&d=56+Mountain~4+Humility";
  for (const tail of [".", ")", "!", '"', "%22", "),"]) assert.deepEqual(readLink(old + tail)?.state.lines.at(-1), { name: "Humility", qty: 4, board: "main" }, tail);
  // A sideboard ending in "Ach! Hans, Run!" keeps its "!", even with junk after it.
  const bang = "#d=60+Mountain&s=15+Ach%21+Hans%2C+Run%21";
  for (const tail of ["", ".", ")", "!"]) assert.equal(readLink(bang + tail)?.state.lines.at(-1)?.name, "Ach! Hans, Run!", tail);
  // Junk after a value in the middle (an app's "." before the &e=1) is dropped too.
  assert.equal(readLink("#d=56+Mountain~4+Humility.&e=1")?.state.lines[1].name, "Humility");
});

test("a link cut short says so: no e=1 and fewer than 60 main-deck cards with nothing after them, or an s= value under 15", () => {
  const h = encodeState(full);
  assert.equal(readLink(h)?.cut, false);
  // Cut in the main deck (the sideboard lost with it) or in the sideboard.
  const cutMain = h.slice(0, h.indexOf("Fireblast"));
  assert.equal(readLink(cutMain)?.cut, true);
  assert.equal(readLink(cutMain)?.state.lines.filter((l) => l.board === "side").length, 0);
  assert.equal(readLink(h.slice(0, h.indexOf("Ach")))?.cut, true);
  // A full 60 + 15 without the end mark: nothing to tell (links from before it).
  assert.equal(readLink(h.slice(0, h.indexOf("&e=1")))?.cut, false);
  assert.equal(readLink("#arch=burn&d=")?.cut, true, "cut right after d=: nothing came through");
  assert.equal(readLink("#arch=burn&d=")?.state.lines.length, 0);
  // Old links without s= or e=: a full main deck opens as it is; under 60, it may have been cut.
  assert.equal(readLink("#arch=burn&d=60+Mountain|2+Pyroblast")?.cut, false);
  assert.equal(readLink("#arch=burn&d=58+Mountain")?.cut, true);
  // Older links with an s= value: the main deck came through whole, a 58-card brew is not cut; a short sideboard is.
  assert.equal(readLink("#d=58+Mountain&s=15+Pyroblast")?.cut, false);
  assert.equal(readLink("#d=60+Mountain&s=3+Pyro")?.cut, true);
  assert.equal(readLink("#d=58+Mountain|2+Pyroblast")?.cut, false, "an old link's | sideboard: can't tell");
  // With the end mark, a short list is just short.
  assert.equal(readLink("#d=20+Mountain&e=1")?.cut, false);
  // The end mark survives the mangling the other tests cover.
  assert.equal(readLink(encodeURIComponent(h))?.cut, false);
  assert.equal(readLink(h.replace(/&/g, "&amp;"))?.cut, false);
  assert.equal(readLink(h.replace(/~/g, "%7E"))?.cut, false);
  assert.equal(readLink("#arch=burn"), null);
});

test("hashInPath: a # encoded as %23 sent the fragment to the server; it goes back to being one", () => {
  assert.equal(hashInPath("/build%23arch=burn&d=4+Lightning+Bolt&e=1"), "/build#arch=burn&d=4+Lightning+Bolt&e=1");
  assert.equal(hashInPath("/build?format=oldschool%23arch=burn&d=1+Mountain"), "/build?format=oldschool#arch=burn&d=1+Mountain");
  // The server hands the query back re-encoded ("arch%3Dburn"): its "=" still reads as one.
  assert.equal(readLink("#arch%3Dburn&d=60+Mountain")?.state.arch, "burn");
  assert.equal(hashInPath("/build"), null);
  assert.equal(hashInPath("/build?arch=burn"), null);
  assert.equal(hashInPath("/cards%23x"), null);
  // The fragment it hands back decodes as the link did.
  const h = encodeState(full);
  assert.deepEqual(readLink(hashInPath(`/build%23${h}`)!.split("#")[1]), readLink(h));
});

test("addCopies and moveBoard: a line at 0 keeps its place; a move merges into the other board", () => {
  let ls: Line[] = [line("bolt", 3), line("pyro", 1, "side")];
  ls = addCopies(ls, { key: "bolt", name: "Lightning Bolt" }, "main", 1);
  assert.equal(ls[0].qty, 4);
  ls = addCopies(ls, { key: "bolt", name: "Lightning Bolt" }, "main", -9);
  assert.deepEqual(ls[0], line("bolt", 0));
  ls = addCopies(ls, { key: "blast", name: "Fireblast" }, "main", 4);
  assert.deepEqual(ls[2], line("blast", 4));
  assert.equal(addCopies(ls, { key: "new", name: "New" }, "main", -1), ls);
  const moved = moveBoard([line("pyro", 2), line("pyro", 1, "side")], "pyro", "main");
  assert.deepEqual(moved, [line("pyro", 0), line("pyro", 3, "side")], "the line it leaves stays at 0, in its place");
});

test("staples: core cards left out, unusual picks and copies that differ from most lists", () => {
  const data = {
    lists: 100,
    main: [
      { key: "bolt", lists: 100, copies: 400 },
      { key: "blast", lists: 94, copies: 376 },
      { key: "mtn", lists: 100, copies: 1600 },
      { key: "odd", lists: 3, copies: 6 },
    ],
  };
  const st = staples([line("bolt", 3), line("mtn", 18), line("odd", 2), line("pyro", 2)], data, cards);
  assert.deepEqual(
    st.missing.map((m) => [m.name, m.lists, m.usual]),
    [["Fireblast", 94, 4]],
  );
  assert.deepEqual([...st.unusual].sort(), ["odd", "pyro"]); // the basic land never is
  assert.deepEqual([...st.counts], [["bolt", 4]]);
  assert.equal(st.thin, false);
  assert.equal(staples([], { lists: 6, main: data.main }, cards).thin, true);
  assert.deepEqual(staples([], { lists: 0, main: [] }, cards).missing, []);
});

test("mana check and price: lands, sources, needs; the 75's price and what is still to buy", () => {
  const ls = [line("bolt", 4), line("blast", 2), line("mtn", 18), line("pyro", 2, "side"), line("odd", 1)];
  const m = manaCheck(ls, cards);
  assert.equal(m.lands, 18);
  assert.equal(m.nonbasic, 0);
  assert.equal(m.sources.R, 18);
  assert.deepEqual(m.needs, [{ colour: "R", cards: 7, most: 2 }]);
  assert.deepEqual(m.curve, [4, 1, 0, 0, 0, 2]);
  const p = priceCheck(ls, cards, new Set(["blast"]));
  assert.equal(Math.round(p.total * 100) / 100, 8 + 10 + 1.8 + 2);
  assert.equal(Math.round(p.toBuy * 100) / 100, 8 + 1.8 + 2);
  assert.equal(p.unpriced, 1);
});

test("legality: banned, not legal, restricted beyond one copy, five copies, unknown cards", () => {
  const issues = legality(
    [
      line("squee", 1),
      line("lotus", 1),
      line("lotus", 1, "side"),
      line("bolt", 3),
      line("bolt", 2, "side"),
      line("mtn", 30),
      { key: "raw:Made Up", name: "Made Up", board: "main", qty: 1 },
    ],
    cards,
    "Premodern",
  );
  assert.deepEqual(
    issues.map((i) => [i.name, i.text]),
    [
      ["Squee, Goblin Nabob", "banned in Premodern"],
      ["Black Lotus", "restricted in Premodern: one copy, 2 listed"],
      ["Lightning Bolt", "5 copies: four at most"],
      ["Made Up", "not a card this site knows: check the spelling"],
    ],
  );
});

test("legality by rule set (Old School): only the names the site does not know, the rule set answers the rest", () => {
  const issues = legality([line("squee", 1), line("lotus", 2), line("bolt", 5), { key: "raw:Made Up", name: "Made Up", board: "main", qty: 1 }], cards, "Old School", true);
  assert.deepEqual(
    issues.map((i) => i.name),
    ["Made Up"],
  );
});

test("legality: a name only the other format knows is not legal here, not a typo (lib/your-cards.ts illegalCards)", () => {
  // Chain Lightning is an Old School card: in Premodern the site has no such card, but it is no misspelling.
  const elsewhere = new Map([["chain lightning", "Chain Lightning"]]);
  const pasted = [
    { key: "raw:chain lightning", name: "chain lightning", board: "main" as const, qty: 4 },
    { key: "raw:Made Up", name: "Made Up", board: "main" as const, qty: 1 },
    line("squee", 1),
  ];
  assert.deepEqual(
    legality(pasted, cards, "Premodern", false, elsewhere).map((i) => [i.name, i.text]),
    [
      ["Chain Lightning", "not legal in Premodern"],
      ["Made Up", "not a card this site knows: check the spelling"],
      ["Squee, Goblin Nabob", "banned in Premodern"],
    ],
  );
  // Old School by rule set: the rule set answers the cards it has; one it lacks entirely is still said.
  const os = new Map([["survival of the fittest", "Survival of the Fittest"]]);
  assert.deepEqual(
    legality([{ key: "raw:Survival of the Fittest", name: "Survival of the Fittest", board: "main", qty: 1 }, line("squee", 1)], cards, "Old School", true, os).map(
      (i) => [i.name, i.text],
    ),
    [["Survival of the Fittest", "not legal in Old School"]],
  );
});

test("counts and problems, with a rule set's card issues (its size issues are the count warnings already)", () => {
  const c = counts([line("bolt", 4), line("mtn", 50), line("pyro", 16, "side"), line("blast", 0)]);
  assert.deepEqual(c, { main: 54, side: 16, warnings: ["The main deck has 54 cards: 60 at least.", "The sideboard has 16 cards: 15 at most."] });
  assert.equal(problemCount(c, [{ key: "x", name: "X", text: "banned" }]), 3);
  assert.equal(problemCount(c, [], [{ kind: "main-size" }, { kind: "side-size" }, { kind: "copies" }, { kind: "fallen-empires" }]), 4);
  assert.equal(adviceCount(null), 0);
});

test("listStats: land counts, sources and the average curve per list", () => {
  const rows = [
    { lid: 1, key: "mtn", qty: 18 },
    { lid: 1, key: "bolt", qty: 4 },
    { lid: 2, key: "mtn", qty: 20 },
    { lid: 2, key: "blast", qty: 2 },
  ];
  const s = listStats(rows, cards);
  assert.deepEqual(s.lands, { median: 19, lo: 18, hi: 20 });
  assert.deepEqual(s.nonbasic, { median: 0, lo: 0, hi: 0 });
  assert.deepEqual(s.sources, { R: { median: 19, lo: 18, hi: 20 } });
  assert.deepEqual(s.curve, [2, 0, 0, 0, 0, 1]);
  assert.equal(dist([]), null);
});

test("colour gaps: a sideboard card's colour without a source warns as a main-deck card's does", () => {
  const cs = new Map(
    [
      card("isl", "Island", "Basic Land — Island"),
      card("pln", "Plains", "Basic Land — Plains"),
      card("cs", "Counterspell", "Instant", { mana_cost: "{U}{U}" }),
      card("reb", "Red Elemental Blast", "Instant", { mana_cost: "{R}" }),
      card("dr", "Dark Ritual", "Instant", { mana_cost: "{B}" }),
    ].map((c) => [c.key, c]),
  );
  const l = (key: string, qty: number, board: "main" | "side" = "main"): Line => ({ key, name: cs.get(key)!.name, qty, board });
  const m = manaCheck([l("isl", 10), l("pln", 10), l("cs", 4), l("dr", 1), l("reb", 3, "side")], cs);
  assert.deepEqual(
    m.sideNeeds.map((n) => [n.colour, n.cards]),
    [["R", 3]],
  );
  assert.deepEqual(colourGaps(m), [
    { colour: "B", main: 1, side: 0 },
    { colour: "R", main: 0, side: 3 },
  ]);
  // No land yet: quiet.
  assert.deepEqual(colourGaps(manaCheck([l("reb", 3, "side")], cs)), []);
});

test("owned cards: distinct cards ticked, and what is still to buy over both boards", () => {
  const ls = [line("bolt", 4), line("pyro", 2), line("pyro", 1, "side"), line("blast", 0), line("mtn", 18)];
  const owned = new Set(["pyro", "blast"]);
  assert.deepEqual(ownedTally(ls, owned), { owned: 1, cards: 3 }, "Pyroblast in both boards counts once; a line at 0 not at all");
  assert.deepEqual(ownedTally([], owned), { owned: 0, cards: 0 });
  assert.deepEqual(stillNeeded(ls, new Set(["bolt"])), [
    { name: "Pyroblast", qty: 3 },
    { name: "Mountain", qty: 18 },
  ]);
  assert.deepEqual(stillNeeded(ls, owned), [
    { name: "Lightning Bolt", qty: 4 },
    { name: "Mountain", qty: 18 },
  ]);
});

test("barSummary: labelled counts, the price and what is still to buy, problems before notes", () => {
  const price = { total: 147.2, toBuy: 138, unpriced: 0 };
  const c = counts([line("mtn", 58), line("pyro", 15, "side")]);
  const s = barSummary({ counts: c, problems: problemCount(c, []), notes: 2, price, anyOwned: true, currency: "eur" });
  assert.deepEqual(
    s.counts.map((p) => p.long),
    ["Main 58/60", "Side 15"],
  );
  assert.deepEqual(
    s.prices.map((p) => p.long),
    ["€147", "€138 to buy"],
  );
  assert.deepEqual(s.status, { kind: "problem", text: "1 problem" }, "58 cards: a problem, not a note");
  assert.equal(s.label, "main deck 58 of 60, sideboard 15, €147 in all, €138 still to buy, 1 problem");
  const ok = barSummary({
    counts: counts([line("mtn", 60)]),
    problems: 0,
    notes: 1,
    price: { ...price, unpriced: 1 },
    anyOwned: false,
    currency: "usd",
  });
  assert.deepEqual(
    ok.prices.map((p) => p.long),
    ["≈$147"],
    "no ticks: no to-buy",
  );
  assert.deepEqual(ok.status, { kind: "note", text: "1 note" });
  assert.equal(barSummary({ counts: counts([line("mtn", 60)]), problems: 0, notes: 0, price, anyOwned: false, currency: "eur" }).status, null);
});
