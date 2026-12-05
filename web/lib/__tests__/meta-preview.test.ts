import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFilters, type SearchParams } from "../filters";
import type { GameFormat } from "../formats";
import {
  imageFilters,
  imageQualifiers,
  isFilteredView,
  keptFilters,
  metaImageUrl,
  metaPreviewDescription,
  metaPreviewTitle,
  pairsToSearch,
  searchPairs,
  type MetaView,
} from "../meta-preview";
import type { ShareBounds } from "../share-links";

const bounds: ShareBounds = {
  first: "2025-01",
  last: "2026-10",
  card: (v) => (v.toLowerCase() === "lightning bolt" ? "Lightning Bolt" : null),
  archetype: () => false,
  country: () => null,
};

const view = (sp: SearchParams, format: GameFormat = "premodern", cards: string | null = null): MetaView => ({
  format,
  f: parseFilters(sp, bounds.first, bounds.last, format),
  explicitRange: sp.from !== undefined || sp.to !== undefined,
  cards,
});

test("filtered views: a filter-bar value or a card on /archetypes; format, prices and defaults are not filters", () => {
  assert.equal(isFilteredView("/", {}), false);
  assert.equal(isFilteredView("/", { format: "oldschool", cur: "usd" }), false);
  assert.equal(isFilteredView("/archetypes", { platform: "all", top8: "0", sort: "change" }), false);
  assert.equal(isFilteredView("/archetypes", { from: "nonsense" }), false);
  assert.equal(isFilteredView("/archetypes", { rules: "xpoint" }), true);
  assert.equal(isFilteredView("/", { platform: "mtgo" }), true);
  assert.equal(isFilteredView("/archetypes", { card: "Lightning Bolt" }), true);
  assert.equal(isFilteredView("/", { card: "Lightning Bolt" }), false); // the home page has no card filter
});

test("titles name the format, the filters and the range", () => {
  assert.equal(metaPreviewTitle(view({ from: "2025-11", to: "2026-10", format: "oldschool", rules: "xpoint" }, "oldschool")), "Old School X-point meta, Nov 2025 – Oct 2026");
  assert.equal(metaPreviewTitle(view({ platform: "mtgo" })), "Premodern MTGO meta, last 3 months");
  assert.equal(metaPreviewTitle(view({ rules: "swedish" }, "oldschool")), "Old School Swedish meta, last 12 months");
  assert.equal(metaPreviewTitle(view({ rules: "other" }, "oldschool")), "Old School local-rules meta, last 12 months");
  assert.equal(
    metaPreviewTitle(view({ platform: "paper", top8: "1", minPlayers: "32", region: "Spain", from: "2026-08" })),
    "Premodern paper top-8 meta in Spain at 32+ player events, Aug–Oct 2026",
  );
  assert.equal(metaPreviewTitle(view({ from: "2026-10", to: "2026-10" })), "Premodern meta, Oct 2026");
  assert.equal(metaPreviewTitle(view({ card: "Lightning Bolt" }, "premodern", "with Lightning Bolt")), "Premodern archetypes with Lightning Bolt, last 3 months");
  // A rule set is Old School's: ignored in Premodern.
  assert.equal(metaPreviewTitle(view({ rules: "xpoint", platform: "mtgo" })), "Premodern MTGO meta, last 3 months");
});

test("descriptions: decks, events and the top three with their shares", () => {
  const v = view({ from: "2025-11", to: "2026-10", rules: "xpoint" }, "oldschool");
  const top = [
    { name: "The Deck", share: 0.2143 },
    { name: "Robots", share: 0.12 },
    { name: "Mono Black", share: 0.0989 },
    { name: "Fourth", share: 0.05 },
  ];
  assert.equal(
    metaPreviewDescription(v, { decks: 182, events: 23, archetypes: 30, top }),
    "Old School X-point meta, Nov 2025 – Oct 2026: 182 decks from 23 events. Most played: The Deck 21.4%, Robots 12.0%, Mono Black 9.9% of decks.",
  );
  assert.equal(metaPreviewDescription(view({ platform: "mtgo" }), { decks: 1, events: 1, archetypes: 1, top: [{ name: "Burn", share: 1 }] }), "Premodern MTGO meta, last 3 months: 1 deck from 1 event. Most played: Burn 100.0% of decks.");
  assert.equal(metaPreviewDescription(view({ platform: "mtgo", top8: "1" }), { decks: 0, events: 0, archetypes: 0, top: [] }), "Premodern MTGO top-8 meta, last 3 months: no decks reported for these filters.");
  assert.match(
    metaPreviewDescription(view({ card: "Lightning Bolt" }, "premodern", "with Lightning Bolt"), { decks: 1234, events: 40, archetypes: 18, top }),
    /^Premodern archetypes with Lightning Bolt, last 3 months: 18 archetypes with Lightning Bolt among 1,234 decks from 40 events\. Most played: The Deck 21\.4%/,
  );
});

test("image kicker words", () => {
  assert.deepEqual(imageQualifiers(view({ rules: "xpoint" }, "oldschool")), ["X-point"]);
  assert.deepEqual(imageQualifiers(view({ platform: "mtgo", top8: "1", minPlayers: "64" })), ["MTGO", "Top 8", "64+ players"]);
  assert.deepEqual(imageQualifiers(view({ rules: "other" }, "oldschool")), ["local rules"]);
});

test("image URLs carry only the filters a shared link keeps, in one order", () => {
  const sp = { rules: "xpoint", to: "2026-10", from: "2025-11", format: "oldschool", cur: "usd", sort: "change" };
  const kept = keptFilters("/archetypes", sp, "oldschool", false, bounds);
  assert.deepEqual(kept, [
    ["from", "2025-11"],
    ["to", "2026-10"],
    ["rules", "xpoint"],
  ]);
  assert.equal(metaImageUrl(kept, "oldschool", bounds), "/opengraph-image?from=2025-11&to=2026-10&rules=xpoint&format=oldschool");
  // Premodern: no format; no currency (the bars have no prices).
  assert.equal(metaImageUrl(keptFilters("/", { platform: "mtgo", cur: "usd" }, "premodern", false, bounds), "premodern", bounds), "/opengraph-image?platform=mtgo");
  // Bad values are dropped, months clamped to the data; nothing kept: no filtered image.
  assert.deepEqual(keptFilters("/", { platform: "arena", minPlayers: "33", region: "Spain" }, "premodern", false, bounds), []);
  assert.equal(metaImageUrl([], "premodern", bounds), null);
  assert.deepEqual(keptFilters("/", { from: "2019-01" }, "premodern", false, bounds), [["from", "2025-01"]]);
  // Rule sets are Old School's; the home page has no card filter, /archetypes does (known cards only).
  assert.deepEqual(keptFilters("/", { rules: "xpoint", card: "Lightning Bolt" }, "premodern", false, bounds), []);
  assert.deepEqual(keptFilters("/archetypes", { card: ["lightning bolt", "Not A Card"] }, "premodern", false, bounds), [["card", "Lightning Bolt"]]);
  assert.equal(metaImageUrl([["card", "Lightning Bolt"]], "premodern", bounds), "/opengraph-image?card=Lightning+Bolt");
  // Without the data's bounds nothing is kept.
  assert.deepEqual(keptFilters("/", { platform: "mtgo" }, "premodern", false, null), []);
});

test("the image route reads its query the same way: bad values fall back to the default", () => {
  assert.deepEqual(imageFilters("?from=2025-11&to=2026-10&rules=xpoint&format=oldschool", "oldschool", bounds), [
    ["from", "2025-11"],
    ["to", "2026-10"],
    ["rules", "xpoint"],
  ]);
  assert.deepEqual(imageFilters("?rules=x-wing&platform=arena&minPlayers=999&month=2026-01", "oldschool", bounds), []);
  assert.deepEqual(imageFilters("", "premodern", bounds), []);
  assert.deepEqual(imageFilters("top8=1&top8=1", "premodern", bounds), [["top8", "1"]]);
});

test("search params and pairs round-trip", () => {
  const sp = { card: ["A", "B"], from: "2026-01", x: undefined };
  assert.deepEqual(searchPairs(sp), [
    ["card", "A"],
    ["card", "B"],
    ["from", "2026-01"],
  ]);
  assert.deepEqual(pairsToSearch(searchPairs(sp)), { card: ["A", "B"], from: "2026-01" });
});
