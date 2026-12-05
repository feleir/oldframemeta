// X-points from deck lists: points per deck, the spread, per archetype; and the Old School pip colours.
import test from "node:test";
import assert from "node:assert/strict";
import { deckPoints, listPoints, scoredUnderList, type XpointList } from "../xpoints";
import { heavyColors } from "../meta-overview";

const POINTS = new Map([
  ["Ancestral Recall", 6],
  ["Mind Twist", 4],
  ["Hymn to Tourach", 2],
  ["Mishra's Factory", 1],
]);
const deck = (id: number, archetype: string | null, date = "2026-09-15"): XpointList => ({
  id,
  url: `https://www.tcdecks.net/deck.php?iddeck=${id}`,
  player: `P${id}`,
  archetype,
  event_id: 1,
  event: "Monthly",
  date,
  rank_text: String(id),
  rank_high: id,
});
const lists = [deck(1, "The Deck"), deck(2, "The Deck"), deck(3, "Black Aggro"), deck(4, null)];
const spend = [
  { deck_id: 1, card: "Ancestral Recall", copies: 1 },
  { deck_id: 1, card: "Mind Twist", copies: 1 },
  { deck_id: 2, card: "Ancestral Recall", copies: 1 },
  { deck_id: 2, card: "Mishra's Factory", copies: 2 },
  { deck_id: 3, card: "Hymn to Tourach", copies: 4 },
  { deck_id: 3, card: "Mishra's Factory", copies: 4 },
  { deck_id: 3, card: "Not pointed", copies: 4 },
];

test("points per deck: copies × points over main and side, most points first", () => {
  const d = deckPoints(lists, spend, POINTS);
  assert.deepEqual(
    d.map((x) => [x.id, x.points]),
    [
      [3, 12],
      [1, 10],
      [2, 8],
      [4, 0],
    ],
  );
  assert.deepEqual(d[0].cards, [
    { card: "Hymn to Tourach", copies: 4, points: 8 },
    { card: "Mishra's Factory", copies: 4, points: 4 },
  ]);
});

test("heavy colours: 4+ copies of non-land cards per deck, so a one-card splash does not count", () => {
  const cards = [
    { colors: "U", type_line: "Instant", copies: 4 },
    { colors: "W", type_line: "Instant", copies: 3 },
    { colors: "W", type_line: "Sorcery", copies: 1 },
    { colors: "B", type_line: "Sorcery", copies: 1 }, // Demonic Tutor
    { colors: "G", type_line: "Sorcery", copies: 1 }, // Regrowth
    { colors: "R", type_line: "Land", copies: 4 },
  ];
  assert.equal(heavyColors(cards), "WU");
});

test("listPoints: one list's points, a card on both boards counted once with all its copies", () => {
  const xp = listPoints(
    [
      { card: "Mind Twist", copies: 1 },
      { card: "Lightning Bolt", copies: 4 }, // no points
      { card: "Mishra's Factory", copies: 3 },
      { card: "Mishra's Factory", copies: 1 }, // sideboard
      { card: "Ancestral Recall", copies: 1 },
    ],
    POINTS,
  );
  assert.equal(xp.points, 6 + 4 + 4);
  assert.deepEqual(xp.cards, [
    { card: "Ancestral Recall", copies: 1, points: 6 },
    { card: "Mind Twist", copies: 1, points: 4 },
    { card: "Mishra's Factory", copies: 4, points: 4 },
  ]);
  assert.deepEqual(listPoints([], POINTS), { points: 0, cards: [] });
});

test("scoredUnderList: an X-point event's list from the list's first day on; nothing without that day", () => {
  assert.equal(scoredUnderList("xpoint", true, "2026-03-01", "2026-01-01"), true);
  assert.equal(scoredUnderList("xpoint", true, "2026-01-01", "2026-01-01"), true);
  assert.equal(scoredUnderList("xpoint", true, "2025-12-31", "2026-01-01"), false); // before the list
  assert.equal(scoredUnderList("xpoint", false, "2026-03-01", "2026-01-01"), false); // no list
  assert.equal(scoredUnderList("ec", true, "2026-03-01", "2026-01-01"), false);
  assert.equal(scoredUnderList("xpoint", true, null, "2026-01-01"), false); // undated
  // The data has no first day (site_meta.points_since NULL): the page skips scoring rather than failing.
  assert.equal(scoredUnderList("xpoint", true, "2026-03-01", null), false);
});

