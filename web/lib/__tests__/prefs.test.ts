// Remembered filters: saving a choice, restoring it, carrying the filters on links, and which clicks count as a choice.
import test from "node:test";
import assert from "node:assert/strict";
import { CONTEXT_KEYS, contextGroup, fromSaved, isChoiceLink, mergeGroup, pickGroup, toSaved, withCarried } from "../prefs";

test("pickGroup keeps the group's non-empty parameters", () => {
  const p = new URLSearchParams("from=2026-08&to=2026-10&platform=paper&region=&card=x&top8=1");
  assert.deepEqual(pickGroup(p, CONTEXT_KEYS), { from: "2026-08", to: "2026-10", platform: "paper", top8: "1" });
});

test("mergeGroup replaces the page's keys and keeps the others", () => {
  // /regions has no Region select: setting Top 8 there keeps the saved region.
  const keys = CONTEXT_KEYS.filter((k) => k !== "region");
  assert.deepEqual(mergeGroup({ region: "Spain", platform: "mtgo", months: "3" }, { top8: "1" }, keys), { region: "Spain", top8: "1" });
  assert.deepEqual(mergeGroup(undefined, { top8: "1" }, keys), { top8: "1" });
});

test("a range ending at the latest month is saved relative and moves with new data", () => {
  const saved = toSaved({ from: "2026-08", to: "2026-10", top8: "1" }, "2026-10");
  assert.deepEqual(saved, { top8: "1", months: "3" });
  assert.deepEqual(fromSaved(saved, CONTEXT_KEYS, "2025-01", "2026-11"), { top8: "1", from: "2026-09", to: "2026-11" });
  // Clamped to the first month with data.
  assert.deepEqual(fromSaved({ months: "12" }, CONTEXT_KEYS, "2026-05", "2026-10"), { from: "2026-05", to: "2026-10" });
  // A fixed range stays fixed.
  assert.deepEqual(toSaved({ from: "2026-01", to: "2026-03" }, "2026-10"), { from: "2026-01", to: "2026-03" });
  // Keys the page does not have are dropped.
  assert.deepEqual(fromSaved({ region: "Spain", top8: "1" }, ["top8"]), { top8: "1" });
});

test("withCarried adds the filters before the fragment, unless the link sets its own", () => {
  const carry = { from: "2026-08", to: "2026-10", top8: "1" };
  assert.equal(withCarried("/archetypes", carry), "/archetypes?from=2026-08&to=2026-10&top8=1");
  assert.equal(withCarried("/archetypes/burn?format=oldschool#results", carry), "/archetypes/burn?format=oldschool&from=2026-08&to=2026-10&top8=1#results");
  assert.equal(withCarried("/?from=2025-01&to=2025-03", carry), "/?from=2025-01&to=2025-03");
  assert.equal(withCarried("/cards", null), "/cards");
  assert.equal(withCarried("/cards", {}), "/cards");
});

test("only links to the same page with other parameters count as a choice", () => {
  const here = { origin: "https://x.test", pathname: "/archetypes/burn" };
  assert.equal(isChoiceLink("/archetypes/burn?top8=1", here), true);
  assert.equal(isChoiceLink("/archetypes/burn", here), true); // a control back to the defaults
  assert.equal(isChoiceLink("/regions", here), false); // "Compare regions" in a tooltip
  assert.equal(isChoiceLink("#results", here), false);
  assert.equal(isChoiceLink("/archetypes/burn#results", here), false);
  assert.equal(isChoiceLink("https://other.test/archetypes/burn?x=1", here), false);
  assert.equal(isChoiceLink(null, here), false);
});

test("each format has its own context group", () => {
  assert.equal(contextGroup("premodern"), "context");
  assert.equal(contextGroup("oldschool"), "context-oldschool");
});
