// Old School rule sets: the hand-kept data against the chart (Jan 2025) and Eternal Central (2019), and the helpers
// the card, deck, guide and builder pages use.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ANTE_CARDS,
  cardHeadline,
  cardLimit,
  cardRulings,
  deckIssues,
  GLOBAL_RESTRICTED,
  inPool,
  issuesLine,
  LIMIT_CARDS,
  policyPrice,
  policyTotal,
  poolStatus,
  priceLabel,
  pricePolicy,
  RULESETS,
  rulesetForFilter,
  priceMismatchNote,
  rulesetOf,
  rulesetPriceLabel,
  setsAllowed,
  statusLabel,
  VARIANTS,
  X_POINTS,
  type DeckCard,
} from "../rulesets";
import { RULES_FILTER_OPTIONS } from "../filters";
import { priceBasis, printingNote } from "../formats";

const rs = (k: string) => rulesetOf(k)!;
const [SWE, ATL, EC, PAC, BOR] = ["swedish", "atlantic", "ec", "pacific", "boreal"].map(rs);

test("the five variants in the chart's order, then X-points", () => {
  assert.deepEqual(
    RULESETS.map((r) => r.short),
    ["SWE", "ATL", "EC", "PAC", "BOR", "X-pts"],
  );
  assert.equal(VARIANTS.length, 5);
});

test("chart rows: mana burn, Fallen Empires, 1994 promos", () => {
  assert.deepEqual(
    VARIANTS.map((r) => [r.manaBurn, r.fallenEmpires, r.promos1994]),
    [
      [false, false, false],
      [true, true, true],
      [true, true, true],
      [true, true, true],
      [true, true, true],
    ],
  );
});

test("per-card limits match the chart (SWE / ATL / EC / PAC / BOR)", () => {
  const table = Object.fromEntries(LIMIT_CARDS.map((c) => [c, VARIANTS.map((r) => cardLimit(r, c))]));
  assert.deepEqual(table, {
    "Mishra's Workshop": [1, 4, 4, 4, 4],
    Recall: [4, 4, 1, 4, 4],
    "Strip Mine": [1, 1, 4, 4, 4],
    "Time Vault": [4, 4, 1, 1, 4],
    "Plague Rats": [4, 4, 4, "unlimited", 4],
  });
});

test("the global restricted list is one copy everywhere, the Power 9 included", () => {
  assert.equal(GLOBAL_RESTRICTED.length, 20);
  for (const c of ["Black Lotus", "Mox Sapphire", "Ancestral Recall", "Time Walk", "Timetwister", "Library of Alexandria", "Mind Twist", "Chaos Orb"]) {
    for (const r of RULESETS) assert.equal(cardLimit(r, c), 1, `${c} under ${r.label}`);
  }
});

test("ante cards are banned in every rule set; the 1994 promos only in Swedish", () => {
  assert.equal(ANTE_CARDS.length, 7);
  for (const r of RULESETS) {
    assert.equal(cardLimit(r, "Bronze Tablet"), "banned");
    assert.equal(cardLimit(r, "Contract from Below"), "banned");
  }
  assert.equal(cardLimit(SWE, "Arena"), "banned");
  assert.equal(cardLimit(EC, "Arena"), 4);
  assert.equal(cardLimit(ATL, "Sewers of Estark"), 4);
});

test("basic lands are unlimited, other cards four", () => {
  for (const r of RULESETS) assert.equal(cardLimit(r, "Island"), "unlimited");
  assert.equal(cardLimit(EC, "Lightning Bolt"), 4);
  assert.equal(cardLimit(EC, "Strip Mine"), 4);
});

test("X-points: Atlantic's limits with a 10-point budget", () => {
  assert.equal(X_POINTS.pointBudget, 10);
  for (const c of [...LIMIT_CARDS, "Black Lotus", "Arena", "Bronze Tablet"]) assert.equal(cardLimit(X_POINTS, c), cardLimit(ATL, c));
  assert.equal(X_POINTS.fallenEmpires, true);
});

test("rule sets of the filter bar's keys; 'other' and none have none", () => {
  assert.equal(rulesetForFilter("xpoint")?.key, "xpoint");
  assert.equal(rulesetForFilter("ec")?.key, "ec");
  assert.equal(rulesetForFilter("atlantic")?.key, "atlantic");
  assert.equal(rulesetForFilter("swedish")?.key, "swedish");
  assert.equal(rulesetForFilter("other"), null);
  assert.equal(rulesetForFilter(undefined), null);
  // Every classified rule set but "other" maps to one here.
  for (const f of RULES_FILTER_OPTIONS) assert.equal(rulesetForFilter(f.key) !== null, f.key !== "other", f.key);
});

test("card pool by printings: Fallen Empires and promos per variant, later cards out", () => {
  assert.equal(poolStatus(SWE, "Hymn to Tourach", ["fem", "ath", "ptc"]), "fallen-empires");
  assert.equal(poolStatus(EC, "Hymn to Tourach", ["fem", "ath", "ptc"]), "in");
  assert.equal(poolStatus(SWE, "Arena", ["phpr"]), "promo");
  assert.equal(poolStatus(PAC, "Nalathni Dragon", ["pdrc"]), "in");
  assert.equal(poolStatus(BOR, "Force of Will", ["all", "ema"]), "out");
  assert.equal(poolStatus(SWE, "City of Brass", ["arn", "chr"]), "in");
  assert.equal(poolStatus(SWE, "Serra Angel", ["3ed"]), "in"); // a Revised printing proves the card is from 93/94
  assert.equal(poolStatus(EC, "Made Up", null), "unknown");
  assert.equal(inPool(EC, "Made Up", []), true);
  assert.equal(inPool(BOR, "Force of Will", ["all"]), false);
});

test("printings and price policy: Swedish the 93/94 sets and Summer Magic, the others any reprint", () => {
  assert.deepEqual(setsAllowed(SWE), ["lea", "leb", "2ed", "arn", "atq", "leg", "drk", "sum"]);
  assert.equal(setsAllowed(EC), null);
  assert.equal(pricePolicy(SWE), "originals");
  for (const r of [ATL, EC, PAC, BOR, X_POINTS]) assert.equal(pricePolicy(r), "reprints");
});

test("policy prices: originals, reprints with and without CE/IE", () => {
  const lotus = { originals: 13617, reprints: 13617, reprints_ce: 2753 };
  assert.equal(policyPrice(lotus, "originals", true), 13617);
  assert.equal(policyPrice(lotus, "reprints", true), 2753);
  assert.equal(policyPrice(lotus, "reprints", false), 13617);
  assert.equal(policyPrice({ originals: null, reprints: 30, reprints_ce: null }, "reprints", true), 30); // no CE printing: the reprint
  assert.equal(policyPrice(undefined, "reprints", true), null);
  const t = policyTotal(
    [
      { qty: 1, prices: lotus },
      { qty: 4, prices: { originals: 860, reprints: 30, reprints_ce: 30 } },
      { qty: 2, prices: { originals: null, reprints: 1, reprints_ce: 1 } },
    ],
    "originals",
    true,
  );
  assert.deepEqual(t, { total: 13617 + 4 * 860, missing: 1 });
});

const deck = (cards: [number, string, string[]?, ("main" | "side")?][]): DeckCard[] =>
  cards.map(([qty, name, sets, board]) => ({ qty, name, sets: sets ?? ["lea"], board: board ?? "main" }));

test("deck issues: copies over both boards against the variant's limits", () => {
  const list = deck([
    [2, "Strip Mine", ["atq"]],
    [1, "Strip Mine", ["atq"], "side"],
    [2, "Recall", ["leg"]],
    [56, "Island"],
  ]);
  assert.deepEqual(
    deckIssues(SWE, list).map((i) => i.text),
    ["3 Strip Mine (1 allowed)"],
  );
  assert.deepEqual(
    deckIssues(EC, list).map((i) => i.text),
    ["2 Recall (1 allowed)"],
  );
  assert.deepEqual(deckIssues(PAC, list), []);
});

test("deck issues: banned, Fallen Empires, promos, cards outside the pool", () => {
  const list = deck([
    [1, "Bronze Tablet", ["atq"]],
    [4, "Hymn to Tourach", ["fem"]],
    [1, "Arena", ["phpr"]],
    [1, "Force of Will", ["all"]],
    [53, "Swamp"],
  ]);
  assert.deepEqual(
    deckIssues(SWE, list).map((i) => i.kind),
    ["banned", "fallen-empires", "promo", "pool"],
  );
  assert.deepEqual(
    deckIssues(EC, list).map((i) => i.text),
    ["Bronze Tablet banned (ante)", "Force of Will: not in the 93/94 card pool"],
  );
});

test("deck issues: 60 main-deck cards at least, 15 in the sideboard at most; nothing on an empty list", () => {
  const list = deck([
    [50, "Island"],
    [16, "Mountain", ["lea"], "side"],
  ]);
  assert.deepEqual(
    deckIssues(BOR, list).map((i) => i.text),
    ["50 main-deck cards (60 at least)", "16 sideboard cards (15 at most)"],
  );
  assert.deepEqual(deckIssues(BOR, []), []);
});

test("deck issues: X-points over the budget, counted over both boards", () => {
  const points = new Map([
    ["Ancestral Recall", 6],
    ["Mind Twist", 4],
    ["Hymn to Tourach", 1],
  ]);
  const list = deck([
    [1, "Ancestral Recall"],
    [1, "Mind Twist"],
    [1, "Hymn to Tourach", ["fem"], "side"],
    [58, "Island"],
  ]);
  assert.deepEqual(
    deckIssues(X_POINTS, list, points).map((i) => i.text),
    ["11 points (10 at most)"],
  );
  assert.deepEqual(deckIssues(ATL, list, points), []); // no budget outside X-points
  assert.deepEqual(deckIssues(X_POINTS, [...list.slice(1), { name: "Island", qty: 1, board: "main" }], points), []);
});

test("issues in one line, the rest counted", () => {
  const issues = deckIssues(
    SWE,
    deck([
      [2, "Strip Mine", ["atq"]],
      [2, "Mishra's Workshop", ["atq"]],
      [4, "Hymn to Tourach", ["fem"]],
      [1, "Arena", ["phpr"]],
      [1, "Bronze Tablet", ["atq"]],
      [50, "Swamp"],
    ]),
  );
  assert.equal(issuesLine(issues, 3), "2 Strip Mine (1 allowed), 2 Mishra's Workshop (1 allowed), Hymn to Tourach: Fallen Empires card, 2 more");
});

test("card rulings per rule set, with X-points", () => {
  const r = cardRulings("Mishra's Workshop", ["atq"], 3);
  assert.deepEqual(
    r.map((x) => [x.ruleset.short, x.status, x.points]),
    [
      ["SWE", 1, null],
      ["ATL", 4, null],
      ["EC", 4, null],
      ["PAC", 4, null],
      ["BOR", 4, null],
      ["X-pts", 4, 3],
    ],
  );
  assert.deepEqual(
    cardRulings("Hymn to Tourach", ["fem"], null).map((x) => x.status),
    ["Fallen Empires", 4, 4, 4, 4, 4],
  );
  assert.deepEqual(
    cardRulings("Arena", ["phpr"], null).map((x) => x.status),
    ["banned", 4, 4, 4, 4, 4],
  );
  assert.ok(cardRulings("Force of Will", ["all"], null).every((x) => x.status === "not in the pool"));
  assert.deepEqual(
    cardRulings("Plague Rats", ["lea"], null).map((x) => statusLabel(x.status)),
    ["4", "4", "4", "no limit", "4", "4"],
  );
  assert.equal(statusLabel(1), "1 (restricted)");
  assert.equal(statusLabel("Fallen Empires"), "not allowed (Fallen Empires)");
});

test("card headline: one answer when every rule set agrees, else a pointer to the table", () => {
  const head = (name: string, sets: string[]) => cardHeadline(cardRulings(name, sets, null)).text;
  assert.equal(head("Black Lotus", ["lea"]), "Restricted under all rule sets");
  assert.equal(head("Serendib Efreet", ["arn"]), "Legal under all rule sets");
  assert.equal(head("Contract from Below", ["lea"]), "Banned under all rule sets");
  assert.equal(head("Force of Will", ["all"]), "Not legal under any rule set");
  // Strip Mine: one copy in Swedish, Atlantic and X-points, four elsewhere; Time Vault: one in EC and Pacific.
  assert.equal(head("Strip Mine", ["atq"]), "Differs by rule set: see below");
  assert.equal(head("Time Vault", ["lea"]), "Differs by rule set: see below");
  assert.equal(head("Plague Rats", ["lea"]), "Differs by rule set: see below"); // 4 against no limit (Pacific)
  assert.equal(cardHeadline(cardRulings("Time Vault", ["lea"], null)).tone, "differs");
});

test("price labels: one wording for every Old School total", () => {
  assert.equal(priceLabel("reprints", true), "cheapest printing incl. CE/IE");
  assert.equal(priceLabel("reprints", false), "cheapest printing excl. CE/IE");
  assert.equal(priceLabel("originals", true), "93/94 printings (Swedish rules)");
  assert.equal(rulesetPriceLabel(SWE, false), "93/94 printings (Swedish rules)");
  assert.equal(rulesetPriceLabel(BOR, false), "cheapest printing excl. CE/IE");
  assert.equal(priceBasis("oldschool", true), "cheapest printing incl. CE/IE");
  assert.equal(priceBasis("premodern", false), "cheapest printing");
  assert.equal(printingNote("oldschool", false), "old-frame printing excl. CE/IE");
  assert.equal(printingNote("premodern", true), "printing");
});

test("priceMismatchNote: only a rule set whose printings the list prices do not follow (Swedish)", () => {
  assert.match(priceMismatchNote("swedish")!, /^Not Swedish prices/);
  for (const k of ["xpoint", "ec", "atlantic", "other", null, undefined, "nonsense"]) assert.equal(priceMismatchNote(k), null, String(k));
});
