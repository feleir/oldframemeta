// recent-decks.ts: one entry per deck through its edits, the edited decks kept longest, storage failure survived.
import assert from "node:assert/strict";
import test from "node:test";
import { MAX_RECENT, ago, readRecent, recentKey, recentLine, rememberDeck, withDeck, type RecentDeck } from "../recent-decks";
import { fakeStorage } from "./helpers/storage";

const g = globalThis as unknown as { localStorage?: Storage };

const deck = (id: string, at: number, extra: Partial<RecentDeck> = {}): RecentDeck => ({
  id,
  hash: `arch=burn&d=${id}&e=1`,
  label: "Burn",
  main: 60,
  side: 15,
  at,
  edited: true,
  ...extra,
});

test("edits to one deck update its entry; the same deck under another id is one entry", () => {
  let list = withDeck([], deck("a", 1));
  list = withDeck(list, { ...deck("a", 2), hash: "arch=burn&d=a2&e=1", main: 59 });
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].main, list[0].at], [59, 2]);
  list = withDeck(list, deck("b", 3));
  assert.deepEqual(
    list.map((e) => e.id),
    ["b", "a"],
  );
  // Deck b's list saved again by another tab (another id): still one entry.
  list = withDeck(list, { ...deck("c", 4), hash: deck("b", 0).hash });
  assert.deepEqual(
    list.map((e) => e.id),
    ["c", "a"],
  );
  // An unedited copy of a listed deck keeps the listed entry.
  assert.equal(withDeck(list, { ...deck("d", 5), hash: list[1].hash, edited: false }), list);
});

test("over five, the oldest unedited deck goes first, then the oldest", () => {
  let list: RecentDeck[] = [];
  list = withDeck(list, deck("edited-old", 1));
  for (let i = 0; i < MAX_RECENT; i++) list = withDeck(list, deck(`looked-${i}`, 10 + i, { edited: false }));
  assert.equal(list.length, MAX_RECENT);
  assert.ok(list.some((e) => e.id === "edited-old"), "the edited deck stays");
  assert.ok(!list.some((e) => e.id === "looked-0"));
  for (let i = 0; i < MAX_RECENT; i++) list = withDeck(list, deck(`e-${i}`, 100 + i));
  assert.deepEqual(
    list.map((e) => e.id),
    ["e-4", "e-3", "e-2", "e-1", "e-0"],
  );
});

test("rememberDeck and readRecent go through localStorage, per format, and survive refusal or junk", () => {
  g.localStorage = fakeStorage();
  rememberDeck("premodern", deck("a", 1));
  rememberDeck("premodern", deck("b", 2));
  assert.deepEqual(
    readRecent("premodern").map((e) => e.id),
    ["b", "a"],
  );
  assert.deepEqual(readRecent("oldschool"), []);
  g.localStorage.setItem(recentKey("premodern"), JSON.stringify([deck("x", 1), { id: 3 }, null, "x"]));
  assert.deepEqual(
    readRecent("premodern").map((e) => e.id),
    ["x"],
  );
  g.localStorage.setItem(recentKey("premodern"), "{not json");
  assert.deepEqual(readRecent("premodern"), []);
  g.localStorage = fakeStorage(true);
  assert.deepEqual(readRecent("premodern"), []);
  assert.deepEqual(
    rememberDeck("premodern", deck("a", 1)).map((e) => e.id),
    ["a"],
  );
  delete g.localStorage;
  assert.deepEqual(readRecent("premodern"), []);
});

test("an entry in words", () => {
  const now = Date.UTC(2026, 10, 16, 12);
  assert.equal(recentLine(deck("a", now - 5 * 60_000, { main: 58 }), now), "Burn · 58 + 15 · edited 5 min ago");
  assert.equal(recentLine(deck("a", now - 10_000, { edited: false, label: "From Pyrostatic Pillar", main: 4, side: 0 }), now), "From Pyrostatic Pillar · 4 + 0 · opened just now");
  assert.deepEqual(
    [3 * 3600_000, 30 * 3600_000, 4 * 86_400_000, 40 * 86_400_000].map((d) => ago(now - d, now)),
    ["3 h ago", "yesterday", "4 days ago", "on 2026-10-07"],
  );
});
