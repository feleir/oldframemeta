import assert from "node:assert/strict";
import test from "node:test";
import { FORMAT_COOKIE } from "../request-mode";
import { SECTIONS, sectionRequests } from "../warm";
import { archetypeSlugs } from "../warm-plan";

test("archetypeSlugs: the index's archetype links in order, each once, without Unclassified", () => {
  const html = '<a href="/archetypes/burn?from=2026-08">Burn</a><a href="/archetypes/goblins?x=1">G</a><a href="/archetypes/burn#results">b</a>' +
    '<a href="/archetypes/unclassified?from=1">U</a><a href="/archetypes?sort=price">sort</a><a href="/archetypes/the-deck">T</a>';
  assert.deepEqual(archetypeSlugs(html), ["burn", "goblins", "the-deck"]);
});

test("sectionRequests warms /events, /opengraph-image, and uses the fmt=oldschool cookie", () => {
  assert.ok(SECTIONS.premodern.includes("/events"));
  assert.ok(SECTIONS.premodern.includes("/opengraph-image"));
  assert.ok(SECTIONS.oldschool.includes("/events"));
  assert.ok(SECTIONS.oldschool.includes("/opengraph-image"));
  const reqs = sectionRequests();
  assert.ok(reqs.some((r) => r.path === "/events" && !r.cookie && !r.lang));
  assert.ok(reqs.some((r) => r.path === "/events" && r.lang === "en-US"));
  assert.ok(reqs.some((r) => r.path === "/opengraph-image" && !r.cookie));
  assert.ok(reqs.some((r) => r.path === "/opengraph-image?format=oldschool"));
  const osCookieReqs = reqs.filter((r) => r.cookie);
  assert.ok(osCookieReqs.length > 0);
  for (const r of osCookieReqs) assert.equal(r.cookie, `${FORMAT_COOKIE}=oldschool`);
});
