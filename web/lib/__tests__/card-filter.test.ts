import assert from "node:assert/strict";
import { test } from "node:test";
import { addTerm, cardFilterParams, cardFilterQuery, copiesText, describeCardFilter, MAX_CARDS, parseCardFilter, removeTerm, replaceTerm, setTermMode, toggleTerm, withCardFilter, withCardFilterPage } from "../card-filter";
import { filtersQuery, parseFilters } from "../filters";

test("parses with and without cards, match and board", () => {
  const s = parseCardFilter({ card: ["Sylvan Library", "Rishadan Port"], not: "Mishra's Factory", match: "any", board: "main" });
  assert.deepEqual(s.terms, [
    { value: "Sylvan Library", mode: "with" },
    { value: "Rishadan Port", mode: "with" },
    { value: "Mishra's Factory", mode: "without" },
  ]);
  assert.equal(s.match, "any");
  assert.equal(s.board, "main");
});

test("old links: card=X&without=1 means without X", () => {
  assert.deepEqual(parseCardFilter({ card: "abc", without: "1" }).terms, [{ value: "abc", mode: "without" }]);
});

test("blanks and duplicates dropped, at most MAX_CARDS, odd values ignored", () => {
  const s = parseCardFilter({ card: ["", " Bolt ", "bolt", "a", "b", "c", "d", "e", "f"], match: "most", board: "deck" });
  assert.equal(s.terms.length, MAX_CARDS);
  assert.equal(s.terms[0].value, "Bolt");
  assert.equal(s.match, "all");
  assert.equal(s.board, null);
});

test("writes back only what applies", () => {
  const one = parseCardFilter({ card: "Bolt", match: "any", board: "side" });
  assert.deepEqual(cardFilterParams(one), [["card", "Bolt"], ["board", "side"]], "match=any needs two with-cards");
  assert.deepEqual(cardFilterParams(parseCardFilter({ not: "Bolt", board: "main" })), [["not", "Bolt"]], "board needs a with-card");
  assert.deepEqual(cardFilterParams(parseCardFilter({})), []);
});

test("chip actions", () => {
  const s = parseCardFilter({ card: ["A", "B"] });
  assert.deepEqual(toggleTerm(s, 1).terms[1], { value: "B", mode: "without" });
  assert.deepEqual(removeTerm(s, 0).terms, [{ value: "B", mode: "with" }]);
  assert.equal(addTerm(s, "a").terms.length, 2, "already there");
  assert.equal(addTerm(s, "C").terms.length, 3);
  assert.deepEqual(setTermMode(s, 0, "without").terms[0], { value: "A", mode: "without" });
  assert.deepEqual(setTermMode(s, 0, "with").terms[0], { value: "A", mode: "with" });
  const t = parseCardFilter({ card: "tradewind", not: "B" });
  assert.deepEqual(replaceTerm(t, 0, "Tradewind Rider").terms, [{ value: "Tradewind Rider", mode: "with" }, { value: "B", mode: "without" }]);
  assert.deepEqual(replaceTerm(t, 0, "b").terms, [{ value: "B", mode: "without" }], "replacing with a card already there drops the term");
});

test("description", () => {
  assert.equal(
    describeCardFilter([{ name: "Sylvan Library", mode: "with" }, { name: "Rishadan Port", mode: "with" }, { name: "Mishra's Factory", mode: "without" }], "all", "main"),
    "with Sylvan Library and Rishadan Port (main deck), without Mishra's Factory",
  );
  assert.equal(describeCardFilter([{ name: "A", mode: "with" }, { name: "B", mode: "with" }, { name: "C", mode: "with" }], "any", null), "with any of A, B or C");
  assert.equal(describeCardFilter([{ name: "A", mode: "without" }], "all", null), "without A");
});

test("copies per result row", () => {
  const copies = [
    { key: "a", board: "main" as const, qty: 4 },
    { key: "a", board: "side" as const, qty: 2 },
    { key: "b", board: "side" as const, qty: 1 },
  ];
  assert.equal(copiesText([{ key: "a", name: "A" }], copies), "4× main · 2× side");
  assert.equal(copiesText([{ key: "a", name: "A" }, { key: "b", name: "B" }, { key: "c", name: "C" }], copies), "A 4× main · 2× side; B 1× side");
  assert.equal(copiesText([{ key: "c", name: "C" }], copies), "");
});

test("withCardFilter replaces the card filter's pairs and drops the page", () => {
  const spec = parseCardFilter({ card: ["Bolt", "Fireblast"], match: "any" });
  assert.equal(withCardFilter([["from", "2026-08"], ["card", "Old"], ["not", "X"], ["page", "3"], ["sort", "price"]], spec), "from=2026-08&sort=price&card=Bolt&card=Fireblast&match=any");
  assert.equal(withCardFilter([["card", "Old"], ["without", "1"]], { ...spec, terms: [] }), "");
});

test("cardFilterQuery is the page's filters and kept params with the card filter, as the pages built it by hand", () => {
  const f = parseFilters({ from: "2026-05", top8: "1", region: "Spain" }, "2025-11", "2026-10", "oldschool", "usd");
  const old = (ff: typeof f, keep: Record<string, string>, spec: ReturnType<typeof parseCardFilter>) => withCardFilter([...new URLSearchParams(filtersQuery(ff, keep))], spec);
  const specs = [
    parseCardFilter({}),
    parseCardFilter({ card: "Lightning Bolt" }),
    parseCardFilter({ card: ["Bolt", "Fireblast"], not: "Price of Progress", match: "any", board: "side" }),
  ];
  const keeps: Record<string, string>[] = [{}, { sort: "price", group: "type" }, { wins: "1", maxPrice: "50", colors: "UR" }];
  for (const spec of specs)
    for (const keep of keeps) {
      assert.equal(cardFilterQuery(f, keep, spec), old(f, keep, spec));
      assert.equal(cardFilterQuery({ ...f, from: "2025-11", to: "2026-10" }, keep, spec), old({ ...f, from: "2025-11", to: "2026-10" }, keep, spec));
    }
  assert.equal(
    cardFilterQuery(f, { sort: "price" }, specs[1]),
    "from=2026-05&to=2026-10&top8=1&region=Spain&format=oldschool&cur=usd&sort=price&card=Lightning+Bolt",
  );
  // The filter form's hidden fields: everything but the cards.
  assert.equal(cardFilterQuery(f, {}, { ...specs[2], terms: [] }), "from=2026-05&to=2026-10&top8=1&region=Spain&format=oldschool&cur=usd");
});

test("withCardFilterPage: the card filter as withCardFilter writes it, then the page asked for (Show more)", () => {
  const spec = parseCardFilter({ card: "Earthquake", board: "main" });
  const pairs: [string, string][] = [["from", "2025-11"], ["top8", "1"], ["card", "Old"], ["page", "1"]];
  assert.equal(withCardFilterPage(pairs, spec, "2"), "from=2025-11&top8=1&card=Earthquake&board=main&page=2");
  // No page asked for: as withCardFilter (page 1).
  assert.equal(withCardFilterPage(pairs, spec, undefined), withCardFilter(pairs, spec));
  // Without a card filter too: the archetype page's "Show more" on every page (it linked to itself, 21-25 Nov 2026).
  assert.equal(withCardFilterPage([["from", "2026-09"]], { ...spec, terms: [] }, "3"), "from=2026-09&page=3");
});
