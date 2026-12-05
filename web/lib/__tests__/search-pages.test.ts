// The header search's pages (lib/search-pages.ts) and events (lib/search.ts searchEvents).
import test from "node:test";
import assert from "node:assert/strict";
import { NAV } from "../../components/site/nav";
import { searchEvents } from "../search";
import { SITE_PAGES, searchPages } from "../search-pages";

test("every page of the navigation is searchable, in the formats that have it", () => {
  for (const f of ["premodern", "oldschool"] as const) {
    for (const item of NAV[f]) {
      const path = item.href.split("#")[0];
      if (path === "/build" && item.href.includes("#")) continue; // My decks: a fold of the builder
      assert.ok(SITE_PAGES.some((p) => p.path === path && (!p.only || p.only(f))), `${f} ${item.href}`);
    }
  }
});

test("what people type finds the page that answers it", () => {
  const first = (q: string, f: "premodern" | "oldschool" = "premodern") => searchPages(q, f)[0]?.path;
  assert.equal(first("budget"), "/budget");
  assert.equal(first("cheap"), "/budget");
  assert.equal(first("how to play"), "/guide");
  assert.equal(first("beginner"), "/guide");
  assert.equal(first("ban list"), "/bans");
  assert.equal(first("banned"), "/bans");
  assert.equal(first("matchups"), "/matchups");
  assert.equal(first("points", "oldschool"), "/xpoints");
  // Each format's own pages only.
  assert.equal(searchPages("matchups", "oldschool").length, 0);
  assert.equal(searchPages("xpoints", "premodern").length, 0);
  // Contained, not starting a word, is no answer ("rice" in "price"); one letter is not a search.
  assert.deepEqual(searchPages("rice", "premodern"), []);
  assert.deepEqual(searchPages("b", "premodern"), []);
});

const events = [
  { id: 1, name: "Big Smoke Q3 @ Spellbound Games (London, UK)", date: "2026-09-13", country: "United Kingdom", players: 40 },
  { id: 2, name: "Manchester Premodern September 2026", date: "2026-09-20", country: "United Kingdom", players: 20 },
  { id: 3, name: "Premodern Xpress #18 endstep.cc", date: "2026-11-16", country: null, players: 34 },
  { id: 4, name: "Premodern Xpress #21 - Agus Arbol @ Endstep", date: "2026-11-20", country: null, players: null },
];

test("searchEvents: by name, newest first among equal matches, or by country", () => {
  assert.deepEqual(searchEvents("xpress", events).map((e) => e.id), [4, 3]);
  assert.deepEqual(searchEvents("big smoke", events).map((e) => e.id), [1]);
  assert.deepEqual(searchEvents("united", events).map((e) => e.id), [2, 1]);
  assert.deepEqual(searchEvents("manchester", events).map((e) => e.id), [2]);
  assert.deepEqual(searchEvents("x", events), []);
  assert.equal(searchEvents("premodern", events, 2).length, 2);
});
