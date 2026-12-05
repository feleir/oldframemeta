// Archetype one-liners: curated text wins, the generated fallback is skipped where it would be nonsense.
import test from "node:test";
import assert from "node:assert/strict";
import { describeArchetype } from "../describe";
import { MIN_LISTS } from "../thresholds";

const base = { summary: null, colors: ["U"], macro: "tempo", keyCards: ["Stifle", "Phyrexian Dreadnought", "Daze", "Gush"] };

test("a curated summary is returned trimmed and marked curated", () => {
  const curated = "Mono-red aggro: cheap burn and Cursed Scroll to finish; Fireblast closes games.";
  assert.deepEqual(describeArchetype({ ...base, summary: `  ${curated} ` }), { text: curated, curated: true });
  // the curated text wins over every skip rule
  assert.equal(describeArchetype({ ...base, summary: curated, name: "Rogue", keyCards: [], lists: 0 }).text, curated);
});

test("a blank summary counts as none", () => {
  const r = describeArchetype({ ...base, summary: "   " });
  assert.equal(r.curated, false);
  assert.equal(r.text, "Mono-blue tempo deck built around Stifle, Phyrexian Dreadnought and Daze.");
});

test("the generated sentence names the colours, the type and up to three key cards", () => {
  assert.equal(describeArchetype({ ...base, colors: ["U", "W"], macro: "control", keyCards: ["Standstill"] }).text, "Blue-white control deck built around Standstill.");
  assert.equal(describeArchetype({ ...base, colors: ["U", "B"], macro: null, keyCards: ["Psychatog", "Gush"] }).text, "Blue-black deck built around Psychatog and Gush.");
  assert.equal(describeArchetype({ ...base, colors: ["W", "U", "B"], macro: "combo" }).text.startsWith("3-colour combo deck"), true);
  assert.equal(describeArchetype({ ...base, colors: [], macro: "midrange", keyCards: ["Tangle Wire"] }).text, "Colourless midrange deck built around Tangle Wire.");
  assert.equal(describeArchetype({ ...base, macro: "weird" }).text.startsWith("Mono-blue deck built around"), true);
});

test("Rogue and Unclassified get no generated sentence", () => {
  for (const name of ["Rogue", "rogue", "Unclassified", " UNCLASSIFIED "]) {
    assert.deepEqual(describeArchetype({ ...base, name }), { text: "", curated: false });
  }
  assert.notEqual(describeArchetype({ ...base, name: "Stiflenought" }).text, "");
});

test("no key cards or too few lists: no sentence", () => {
  assert.equal(describeArchetype({ ...base, keyCards: [] }).text, "");
  assert.equal(describeArchetype({ ...base, lists: 0 }).text, "");
  assert.equal(describeArchetype({ ...base, lists: MIN_LISTS - 1 }).text, "");
  assert.notEqual(describeArchetype({ ...base, lists: MIN_LISTS }).text, "");
  // unknown list count (Old School: estimated key cards) keeps the sentence
  assert.notEqual(describeArchetype({ ...base, lists: undefined }).text, "");
});
