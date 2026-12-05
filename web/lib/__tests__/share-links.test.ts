import assert from "node:assert/strict";
import { test } from "node:test";
import { readRemovedMarker, removedMarker, shareCheck, type ShareBounds } from "../share-links";

const CARDS = new Map([
  ["lightning bolt", "Lightning Bolt"],
  ["price of progress", "Price of Progress"],
  ["cursed scroll", "Cursed Scroll"],
  ["fireblast", "Fireblast"],
  ["aether vial", "Æther Vial"],
]);
const bounds: ShareBounds = {
  first: "2025-11",
  last: "2026-11",
  card: (v) => CARDS.get(v.toLowerCase().replace("æ", "ae").trim()) ?? null,
  archetype: (s) => ["burn", "the-deck"].includes(s),
  country: (c) => ["United Kingdom", "Italy", "Spain"].find((x) => x.toLowerCase() === c.toLowerCase()) ?? null,
};
const pm = (url: string, b: ShareBounds | null = bounds) => shareCheck(url, "premodern", false, b);
const os = (url: string) => shareCheck(url, "oldschool", true, bounds);

test("a filter-bar link keeps its range and filters, in one order", () => {
  const r = pm("/archetypes/burn?top8=1&platform=mtgo&from=2026-08&minPlayers=32");
  assert.deepEqual(r, { url: "/archetypes/burn?from=2026-08&minPlayers=32&platform=mtgo&top8=1", dropped: [], filtered: true });
  // Already canonical: unchanged (the page cache then serves it).
  assert.equal(pm(r.url).url, r.url);
});

test("months are clamped to the data, swapped when reversed; unknown values are dropped", () => {
  assert.equal(pm("/?from=2019-01&to=2030-12").url, "/?from=2025-11&to=2026-11");
  assert.equal(pm("/?from=2026-09&to=2026-03").url, "/?from=2026-03&to=2026-09");
  const r = pm("/?from=last-year&minPlayers=33&platform=arena&region=Atlantis");
  assert.equal(r.url, "/");
  assert.deepEqual(r.dropped, ["from", "minPlayers", "platform", "region"]);
});

test("defaults are dropped without a notice", () => {
  assert.deepEqual(pm("/archetypes?platform=all&top8=0&minPlayers=0"), { url: "/archetypes", dropped: [], filtered: false });
});

test("archetype pages keep the range and the evolution step, never the list-over-time cell links", () => {
  const r = pm("/archetypes/burn?from=2026-05&month=2026-09&card=Fireblast&board=main&gran=week&evo=side&page=3");
  assert.equal(r.url, "/archetypes/burn?from=2026-05&gran=week&evo=side");
  assert.deepEqual(r.dropped, ["month", "card", "board", "page"]);
  // Old School steps are quarters and years; weeks are not one of them.
  assert.equal(os("/archetypes/the-deck?gran=week&format=oldschool").url, "/archetypes/the-deck?format=oldschool");
  assert.equal(os("/archetypes/the-deck?gran=year&rules=swedish&format=oldschool").url, "/archetypes/the-deck?rules=swedish&gran=year&format=oldschool");
  assert.equal(pm("/archetypes/burn?rules=swedish").url, "/archetypes/burn"); // rule sets are Old School's
});

test("card filters on /decks, /archetypes and /rogue: known cards in their own spelling, three at most", () => {
  assert.equal(pm("/decks?card=lightning%20bolt&card=CURSED%20SCROLL&match=any&board=main").url, "/decks?card=Lightning+Bolt&card=Cursed+Scroll&match=any&board=main");
  assert.equal(pm("/decks?card=Aether%20Vial").url, "/decks?card=%C3%86ther+Vial");
  const r = pm("/archetypes?card=Fireblast&card=Not%20A%20Card&not=Lightning%20Bolt&card=Price%20of%20Progress&card=Cursed%20Scroll");
  assert.equal(r.url, "/archetypes?card=Fireblast&card=Price+of+Progress&card=Cursed+Scroll");
  assert.deepEqual(r.dropped, ["card", "not"]); // the unknown card, and the fourth one, did not fit
  assert.equal(pm("/archetypes?not=Lightning%20Bolt&card=Fireblast").url, "/archetypes?card=Fireblast&not=Lightning+Bolt");
  assert.deepEqual(pm("/decks?card=Not%20A%20Card").dropped, ["card"]);
  // match=any needs two cards; a board needs a "with" card.
  assert.equal(pm("/decks?card=Fireblast&match=any&board=side").url, "/decks?card=Fireblast&board=side");
  assert.equal(pm("/decks?not=Fireblast&board=side").url, "/decks?not=Fireblast");
  // Not on pages that do not read them.
  assert.equal(pm("/rogue?card=Fireblast").url, "/rogue?card=Fireblast");
});

test("page parameters: budget presets, the builder's start, a comparison, the Cards lists", () => {
  assert.equal(pm("/budget?budget=200").url, "/budget?budget=200");
  assert.equal(pm("/budget?budget=any&cur=usd").url, "/budget?budget=any&cur=usd");
  assert.equal(pm("/budget?budget=199").url, "/budget");
  assert.equal(os("/budget?budget=5000&format=oldschool").url, "/budget?budget=5000&format=oldschool");
  assert.equal(pm("/build?arch=burn&from=2026-06").url, "/build?from=2026-06&arch=burn");
  assert.equal(pm("/build?arch=nope").url, "/build");
  assert.equal(pm("/build?card=fireblast").url, "/build?card=Fireblast");
  assert.equal(pm("/build?deck=119").url, "/build?deck=119");
  assert.equal(pm("/compare?d=12&d=345&diff=1").url, "/compare?d=12&d=345&diff=1");
  assert.equal(pm("/compare?d=12").url, "/compare");
  assert.equal(pm("/compare?d=1&d=2&d=3&d=4&d=5").url, "/compare");
  assert.equal(pm("/compare?d=1&d=1").url, "/compare");
  assert.equal(pm("/cards?type=creature&all=1&q=Bolt").url, "/cards?q=bolt&type=creature&all=1");
  assert.equal(pm(`/cards?q=${"x".repeat(41)}`).url, "/cards");
  assert.equal(pm("/rogue?card=lightning%20bolt&size=64&wins=1&maxPrice=200").url, "/rogue?card=Lightning+Bolt&size=64&wins=1&maxPrice=200");
  assert.equal(pm("/rogue?size=32&maxPrice=150").url, "/rogue");
  assert.equal(pm("/xpoints?board=side&format=oldschool").url, "/xpoints?board=side&format=oldschool");
});

test("pages without shareable parameters, and before the data's months are known, keep only format and prices", () => {
  assert.deepEqual(pm("/trends?from=2026-01&a=2026-01..2026-03"), { url: "/trends", dropped: ["from", "a"], filtered: false });
  assert.equal(pm("/decks/119?format=oldschool&x=1").url, "/decks/119?format=oldschool");
  assert.equal(pm("/archetypes/burn?from=2026-08&format=premodern", null).url, "/archetypes/burn?format=premodern");
  assert.equal(pm("/?format=nope&cur=yen").url, "/");
});

test("the removed-filters marker carries the link back, only to this site", () => {
  const m = removedMarker("/archetypes/burn?month=2026-09&card=Fireblast");
  assert.equal(readRemovedMarker(m), "/archetypes/burn?month=2026-09&card=Fireblast");
  assert.equal(removedMarker(`/x?${"a".repeat(2000)}`), "#filters-removed");
  assert.equal(readRemovedMarker("#filters-removed"), "");
  assert.equal(readRemovedMarker("#filters-removed=https%3A%2F%2Fevil.test%2F"), "");
  assert.equal(readRemovedMarker("#filters-removed=%2F%2Fevil.test"), "");
  assert.equal(readRemovedMarker("#filters-removed=%E0%A4%A"), "");
  assert.equal(readRemovedMarker("#results"), null);
  assert.equal(readRemovedMarker(""), null);
});

test("a region survives when an event has that country, in its own spelling; never in Old School (no regions)", () => {
  assert.deepEqual(pm("/?region=united%20kingdom&from=2026-06&to=2026-11"), { url: "/?from=2026-06&to=2026-11&region=United+Kingdom", dropped: [], filtered: true });
  assert.equal(pm("/archetypes/burn?region=Italy").url, "/archetypes/burn?region=Italy");
  assert.deepEqual(pm("/regions?region=Atlantis").dropped, ["region"]);
  assert.deepEqual(pm(`/?region=${"x".repeat(80)}`).dropped, ["region"]);
  assert.equal(os("/?region=Italy&format=oldschool").url, "/?format=oldschool");
});

test("/events keeps its own filters (lib/events.ts eventQueryParams), never the page", () => {
  const r = pm("/events?page=3&month=2026-09&region=Spain&size=32&platform=paper&leagues=1");
  assert.deepEqual(r, { url: "/events?platform=paper&size=32&region=Spain&month=2026-09&leagues=1", dropped: ["page"], filtered: true });
  // Unknown or out-of-range values go; the bar's 8/128 sizes are not the events page's.
  assert.deepEqual(pm("/events?month=2019-01&size=128&region=Atlantis&platform=arena").dropped, ["month", "size", "region", "platform"]);
  // Old School: the rule set, no platform.
  assert.equal(os("/events?format=oldschool&rules=xpoint&platform=mtgo").url, "/events?rules=xpoint&format=oldschool");
});
