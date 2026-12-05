import assert from "node:assert/strict";
import test from "node:test";
import { finishSummary, isLeague, placeLabel, placeOf, placeShort } from "../finishes";
import type { Finish } from "../queries";

test("placings: ordinals and top-N ranges", () => {
  assert.equal(placeLabel("1"), "1st");
  assert.equal(placeLabel("22"), "22nd");
  assert.equal(placeLabel("3-4"), "Top 4");
  assert.equal(placeLabel(null), "–");
});

test("MTGO leagues show as 5-0 lists, not as standings", () => {
  assert.ok(isLeague("MTGO League"));
  assert.ok(isLeague("Premodern MTGO Holiday League 5-0 - 2025-12-19"));
  assert.ok(!isLeague("MTGO Challenge 32"));
  assert.ok(!isLeague("Lega Premodern Empoli")); // a paper league with real standings
  assert.ok(!isLeague("Premodern League Madrid"));
  assert.equal(placeShort("2", "MTGO League"), "5-0");
  assert.equal(placeOf("2", 16, "MTGO League"), "5-0 in an MTGO league");
  assert.equal(placeOf("3", 64, "Eurofest"), "3rd of 64");
  assert.equal(placeOf("3", null, "Eurofest"), "3rd");
});

test("finishSummary counts finishes, archetypes (unclassified as one) and wins", () => {
  const f = (aid: number | null, rank: number) => ({ archetype_id: aid, rank_high: rank }) as Finish;
  assert.deepEqual(finishSummary([f(1, 1), f(1, 3), f(null, 2), f(null, 1), f(7, 5)]), { finishes: 5, archetypes: 3, wins: 2 });
  assert.deepEqual(finishSummary([]), { finishes: 0, archetypes: 0, wins: 0 });
});
