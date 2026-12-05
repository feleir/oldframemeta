import assert from "node:assert/strict";
import { test } from "node:test";
import { filteredQuery, unfilteredUrl } from "../request-mode";

test("filtered query strings: anything but format, cur and ce", () => {
  assert.equal(filteredQuery("/archetypes/burn"), false);
  assert.equal(filteredQuery("/archetypes/burn?format=oldschool&cur=usd&ce=1"), false);
  assert.equal(filteredQuery("/archetypes/burn?month=2026-09&card=x&board=main&cur=usd"), true);
  assert.equal(filteredQuery("/?from=2026-01"), true);
  // A comparison is filtered too: lib/share-links.ts decides what a link from outside keeps.
  assert.equal(filteredQuery("/compare?d=12&d=345&format=oldschool"), true);
  assert.equal(filteredQuery("/budget?_rsc=1"), false);
});

test("unfiltered URL keeps format and prices only", () => {
  assert.equal(unfilteredUrl("/archetypes/burn?month=2026-09&card=x&format=oldschool&cur=usd"), "/archetypes/burn?format=oldschool&cur=usd");
  assert.equal(unfilteredUrl("/rogue?size=16"), "/rogue");
  assert.equal(unfilteredUrl("/budget"), "/budget");
});
