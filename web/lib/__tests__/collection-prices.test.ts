// The Budget page's collection prices: one request for the shown archetypes, answers kept by URL, the finish order.
import assert from "node:assert/strict";
import test from "node:test";
import { LIMITS } from "../api-limits";
import { packLists, packRows, unpackLists } from "../archetype-prices";
import { EMPTY_PRICES, finishOrder, listsFor, MAX_PRICE_ARCHETYPES, mergeAnswer, priceSlugs, pricesRequests, retryDelayMs } from "../collection-prices";
import type { PriceRow } from "../still-to-pay";

const row = (name: string, price: number): PriceRow => ({ key: `raw:${name.toLowerCase()}`, name, qty: 4, price, basic: false, side: false });

test("pricesRequests: one request for up to MAX_PRICE_ARCHETYPES archetypes, sorted, naming every choice", () => {
  const [r, ...more] = pricesRequests(["the-deck", "burn", "burn"], "from=2026-08&to=2026-10", "oldschool", "usd", false);
  assert.equal(more.length, 0);
  assert.deepEqual(r.slugs, ["burn", "the-deck"]);
  const u = new URL(r.url, "https://x");
  assert.equal(u.pathname, "/api/archetype-prices");
  assert.equal(u.searchParams.get("arch"), "burn,the-deck");
  assert.equal(u.searchParams.get("format"), "oldschool");
  assert.equal(u.searchParams.get("cur"), "usd");
  assert.equal(u.searchParams.get("ce"), "0");
  assert.equal(u.searchParams.get("from"), "2026-08");
  // The same set in another order is the same URL (one cache entry).
  assert.equal(pricesRequests(["burn", "the-deck"], "from=2026-08&to=2026-10", "oldschool", "usd", false)[0].url, r.url);
  assert.equal(new URL(pricesRequests(["burn"], "", "premodern", "eur", null)[0].url, "https://x").searchParams.has("ce"), false);
  // Old School's ~200 archetypes ("Any" budget): two requests, well inside the burst.
  const many = Array.from({ length: 196 }, (_, i) => `a${String(i).padStart(3, "0")}`);
  const reqs = pricesRequests(many, "", "oldschool", "eur", true);
  assert.deepEqual(reqs.map((x) => x.slugs.length), [MAX_PRICE_ARCHETYPES, 96]);
  assert.ok(reqs.length < LIMITS.archetypePrices.burst);
  assert.deepEqual(pricesRequests([], "", "premodern", "eur", null), []);
});

test("priceSlugs: the route's list, capped", () => {
  assert.deepEqual(priceSlugs(["burn,the-deck", "burn", " x ,BAD,"]), ["burn", "the-deck", "x"]);
  assert.deepEqual(priceSlugs([]), []);
  assert.equal(priceSlugs([Array.from({ length: MAX_PRICE_ARCHETYPES + 1 }, (_, i) => `a${i}`).join(",")]), null);
  assert.equal(priceSlugs([Array.from({ length: MAX_PRICE_ARCHETYPES }, (_, i) => `a${i}`).join(",")])?.length, MAX_PRICE_ARCHETYPES);
});

test("packLists: each card once; unpackLists gives every list back, null without one", () => {
  const burn = packRows([
    { oracle_id: "11111111-1111-1111-1111-111111111111", name: "Lightning Bolt", board: "main", qty: 4, price: 1.234, type_line: "Instant" },
    { oracle_id: null, name: "Mountain", board: "main", qty: 18, price: 0.05, type_line: "Basic Land — Mountain" },
    { oracle_id: "11111111-1111-1111-1111-111111111111", name: "Lightning Bolt", board: "side", qty: 1, price: 1.234, type_line: "Instant" },
  ]);
  const deck = packRows([{ oracle_id: "11111111-1111-1111-1111-111111111111", name: "Lightning Bolt", board: "main", qty: 2, price: 1.234, type_line: "Instant" }]);
  const packed = packLists([
    ["burn", burn],
    ["the-deck", deck],
    ["nothing", null],
  ]);
  assert.equal(packed.cards.length, 2); // Bolt once across both lists
  assert.equal(packed.lists.nothing, null);
  const back = unpackLists(JSON.parse(JSON.stringify(packed)), ["burn", "the-deck", "nothing", "not-answered"]);
  assert.deepEqual(back.get("burn"), [
    { key: "11111111-1111-1111-1111-111111111111", name: "Lightning Bolt", qty: 4, price: 1.23, basic: false, side: false },
    { key: "raw:Mountain", name: "Mountain", qty: 18, price: 0.05, basic: true, side: false },
    { key: "11111111-1111-1111-1111-111111111111", name: "Lightning Bolt", qty: 1, price: 1.23, basic: false, side: true },
  ]);
  assert.equal(back.get("the-deck")?.[0].qty, 2);
  assert.equal(back.get("nothing"), null);
  assert.equal(back.get("not-answered"), null);
  // A failed or malformed answer: every row asked has no estimate.
  assert.deepEqual([...unpackLists({ cards: [], lists: {}, error: "unavailable" }, ["burn"])], [["burn", null]]);
  assert.deepEqual([...unpackLists(null, ["burn"])], [["burn", null]]);
  assert.deepEqual([...unpackLists({ cards: [["k", "n", 1, 0]], lists: { burn: [[7, 4, 0], "x"] } }, ["burn"])], [["burn", null]]);
});

test("answers are kept by the request URLs: a change of filters, currency, format or CE never shows the last numbers", () => {
  const eur = pricesRequests(["burn", "the-deck"], "from=2026-08", "premodern", "eur", null).map((r) => r.url).join(" ");
  const usd = pricesRequests(["burn", "the-deck"], "from=2026-08", "premodern", "usd", null).map((r) => r.url).join(" ");
  const range = pricesRequests(["burn", "the-deck"], "from=2026-05", "premodern", "eur", null).map((r) => r.url).join(" ");
  assert.notEqual(eur, usd);
  assert.notEqual(eur, range);
  let s = mergeAnswer(EMPTY_PRICES, eur, new Map([["burn", [row("Bolt", 1)]], ["the-deck", [row("Moxen", 900)]]]));
  assert.equal(listsFor(s, eur).size, 2);
  // The currency changed: nothing shows until the USD answer is in, and then only what it says.
  assert.equal(listsFor(s, usd).size, 0);
  s = mergeAnswer(s, usd, new Map([["burn", [row("Bolt", 1.2)]], ["the-deck", null]]));
  assert.equal(listsFor(s, usd).get("burn")?.[0].price, 1.2);
  assert.equal(listsFor(s, usd).get("the-deck"), null); // an empty answer clears the row's old value
  assert.equal(listsFor(s, eur).size, 0);
  // Under the same key, a later empty answer clears too.
  s = mergeAnswer(s, usd, new Map([["burn", []]]));
  assert.equal(listsFor(s, usd).get("burn"), null);
  assert.equal(listsFor(mergeAnswer(s, range, new Map()), range).size, 0);
});

test("finishOrder: cheapest first, rows without an estimate last in the page's order (never as the dearest)", () => {
  const toPay: Record<string, number | null | undefined> = { a: 300, b: null, c: 20, d: undefined, e: 20, f: Infinity };
  assert.deepEqual(finishOrder(["a", "b", "c", "d", "e", "f"], (k) => toPay[k]), ["c", "e", "a", "b", "d", "f"]);
  assert.deepEqual(finishOrder([], () => 1), []);
});

test("retryDelayMs: Retry-After, within 1 to 10 seconds", () => {
  assert.equal(retryDelayMs("1"), 1000);
  assert.equal(retryDelayMs("60"), 10000);
  assert.equal(retryDelayMs(null), 2000);
  assert.equal(retryDelayMs("soon"), 2000);
});
