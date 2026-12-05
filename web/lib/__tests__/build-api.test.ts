// The deck builder's API URLs: the base's filters, then format, currency and CE, in a stable order.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApiUrl, buildCardsUrl, buildDataUrl, buildSeedUrl } from "../build-api";
import type { Base } from "../builder";

const base: Base = { arch: "burn", from: "2026-05", to: "2026-10", minPlayers: 32, platform: undefined, top8: true, region: undefined, rules: undefined };

test("buildApiUrl: format and currency always, CE only when the format has it", () => {
  assert.equal(buildApiUrl("/api/build", [["arch", "burn"]], { format: "premodern", currency: "eur", ce: null }), "/api/build?arch=burn&format=premodern&cur=eur");
  assert.equal(buildApiUrl("/api/build", new URLSearchParams("a=1"), { format: "oldschool", currency: "usd", ce: true }), "/api/build?a=1&format=oldschool&cur=usd&ce=1");
  assert.equal(buildApiUrl("/api/build", [], { format: "oldschool", currency: "eur", ce: false }), "/api/build?format=oldschool&cur=eur&ce=0");
});

test("the archetype's data: the base with its archetype", () => {
  assert.equal(
    buildDataUrl(base, { format: "premodern", currency: "eur", ce: null }),
    "/api/build?arch=burn&from=2026-05&to=2026-10&minPlayers=32&top8=1&format=premodern&cur=eur",
  );
});

test("cards by name or id, as the builder and the offline table view ask for them", () => {
  assert.equal(buildCardsUrl({ n: ["Lightning Bolt", "Fireblast"] }, { format: "premodern", currency: "usd", ce: null }), "/api/build/cards?n=Lightning+Bolt&n=Fireblast&format=premodern&cur=usd");
  assert.equal(buildCardsUrl({ id: ["abc"] }, { format: "oldschool", currency: "eur", ce: true }), "/api/build/cards?id=abc&format=oldschool&cur=eur&ce=1");
  // The table view pins EUR and sends no CE: types only, one cacheable answer.
  assert.equal(buildCardsUrl({ n: ["Mox Pearl"] }, { format: "oldschool", currency: "eur", ce: null }), "/api/build/cards?n=Mox+Pearl&format=oldschool&cur=eur");
});

test("a seed card's ideas: the base's filters without its archetype, then the card", () => {
  assert.equal(
    buildSeedUrl("oracle-1", base, { format: "premodern", currency: "eur", ce: null }),
    "/api/build/seed?from=2026-05&to=2026-10&minPlayers=32&top8=1&id=oracle-1&format=premodern&cur=eur",
  );
});
