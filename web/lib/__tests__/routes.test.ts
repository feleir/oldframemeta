// The site's URLs: card, search-hit, archetype and deck pages, query changes, search params.
import assert from "node:assert/strict";
import { test } from "node:test";
import { archetypePath, buildPath, cardHitPath, cardPath, deckPath, eventPath, formatQuery, inFormat, one, withQuery } from "../routes";
import type { CardHit } from "../search";

test("card paths name Old School and keep other parameters", () => {
  assert.equal(cardPath("Mishra's Factory"), "/cards/mishras-factory");
  assert.equal(cardPath("Mox Pearl", "oldschool"), "/cards/mox-pearl?format=oldschool");
  assert.equal(cardPath("Lightning Bolt", "premodern", "format=oldschool&from=2026-01"), "/cards/lightning-bolt?from=2026-01");
});

test("a search hit opens in the current format when it belongs there, else in the one it does", () => {
  const hit = (formats: CardHit["formats"]): CardHit => ({ oracle_id: "x", name: "Mox Pearl", slug: "mox-pearl", mana_cost: null, type_line: null, image_small: null, formats });
  const os = { format: "oldschool" as const, legality: "restricted", share: 0.2, lists: 40 };
  const pm = { format: "premodern" as const, legality: "not_legal", share: 0, lists: 0 };
  assert.equal(cardHitPath(hit([pm, os]), "premodern"), "/cards/mox-pearl?format=oldschool");
  assert.equal(cardHitPath(hit([pm, os]), "oldschool"), "/cards/mox-pearl?format=oldschool");
  assert.equal(cardHitPath(hit([{ ...pm, legality: "legal" }, os]), "premodern"), "/cards/mox-pearl");
});

test("archetype and deck paths", () => {
  assert.equal(archetypePath("burn"), "/archetypes/burn");
  assert.equal(archetypePath("burn", "from=2026-08"), "/archetypes/burn?from=2026-08");
  assert.equal(buildPath("burn"), "/build?arch=burn");
  assert.equal(buildPath("the-deck", "from=2026-01&format=oldschool"), "/build?arch=the-deck&from=2026-01&format=oldschool");
  assert.equal(deckPath(119), "/decks/119");
  assert.equal(deckPath(119, "oldschool"), "/decks/119?format=oldschool");
});

test("withQuery sets some parameters in place, drops those given null or undefined", () => {
  assert.equal(withQuery("/trends?from=2026-08&gran=month&top8=1", { gran: "week", top8: null, sort: "share" }), "/trends?from=2026-08&gran=week&sort=share");
  assert.equal(withQuery("/rogue?page=2", { page: undefined }), "/rogue");
  assert.equal(withQuery("/rogue", { page: "3" }), "/rogue?page=3");
});

test("formatQuery, inFormat and eventPath: one spelling of the Old School suffix", () => {
  assert.equal(formatQuery("oldschool"), "format=oldschool");
  assert.equal(formatQuery("premodern"), "");
  assert.equal(inFormat("/events", "oldschool"), "/events?format=oldschool");
  assert.equal(inFormat("/events", "premodern"), "/events");
  assert.equal(inFormat("/build?deck=12", "oldschool"), "/build?deck=12&format=oldschool");
  // The #fragment stays last, and is never parsed (the builder's state lives there).
  assert.equal(inFormat("/build#arch=burn&d=4%20Bolt", "oldschool"), "/build?format=oldschool#arch=burn&d=4%20Bolt");
  assert.equal(inFormat("/build#arch=burn&d=4%20Bolt", "premodern"), "/build#arch=burn&d=4%20Bolt");
  assert.equal(inFormat("/guide#rule-sets", "oldschool"), "/guide?format=oldschool#rule-sets");
  // Already in the format: unchanged; Premodern drops a format the path names.
  assert.equal(inFormat("/guide?format=oldschool#rule-sets", "oldschool"), "/guide?format=oldschool#rule-sets");
  assert.equal(inFormat("/guide?format=oldschool#rule-sets", "premodern"), "/guide#rule-sets");
  assert.equal(inFormat("/cards?q=Mox%20Pearl", "premodern"), "/cards?q=Mox%20Pearl");
  assert.equal(inFormat("/cards?q=Mox%20Pearl", "oldschool"), "/cards?q=Mox+Pearl&format=oldschool");
  assert.equal(eventPath(812), "/events/812");
  assert.equal(eventPath(812, "oldschool"), "/events/812?format=oldschool");
});

test("one: the first value of a repeated search param", () => {
  assert.equal(one(["a", "b"]), "a");
  assert.equal(one("a"), "a");
  assert.equal(one(undefined), undefined);
});
