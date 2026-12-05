// The navigation (components/site/nav.ts): five sections in the header, each page reachable, tabs per format.
import test from "node:test";
import assert from "node:assert/strict";
import { GUIDE, isCurrent, NAV, NAV_SECTIONS, sectionRoot, tabsFor } from "../../components/site/nav";

test("five sections in the header, six in Old School (X-points)", () => {
  assert.deepEqual(NAV_SECTIONS.premodern.map((s) => s.label), ["Meta", "Archetypes", "Events", "Cards", "Build"]);
  assert.deepEqual(NAV_SECTIONS.oldschool.map((s) => s.label), ["Meta", "Archetypes", "Events", "Cards", "X-points", "Build"]);
  for (const f of ["premodern", "oldschool"] as const) {
    // A section opens on its first tab.
    for (const s of NAV_SECTIONS[f]) assert.equal(s.href, s.tabs[0].href, s.label);
  }
});

test("every page the menus used to list is still linked: as a tab or in the footer", () => {
  const was = ["/", "/trends", "/matchups", "/regions", "/bans", "/archetypes", "/rogue", "/decks", "/events", "/budget", "/cards", "/guide", "/build", "/build#my-decks"];
  const hrefs = new Set(NAV.premodern.map((i) => i.href));
  for (const h of was) assert.ok(hrefs.has(h), h);
  assert.ok(NAV.premodern.includes(GUIDE));
});

test("the format's own pages: Matchups and Regions in Premodern, X-points in Old School", () => {
  const tabs = (f: "premodern" | "oldschool") => NAV_SECTIONS[f].flatMap((s) => s.tabs.map((t) => t.label));
  assert.ok(NAV_SECTIONS.oldschool.some((s) => s.label === "X-points" && s.href === "/xpoints"));
  assert.ok(tabs("premodern").includes("Matchups") && tabs("premodern").includes("Regions") && !tabs("premodern").includes("X-points"));
  assert.ok(!tabs("oldschool").includes("Matchups") && !tabs("oldschool").includes("Regions") && tabs("oldschool").includes("X-points"));
});

test("the current section: its pages, their detail pages and the pages it holds without a tab", () => {
  const current = (path: string) => NAV_SECTIONS.premodern.filter((s) => isCurrent(s, path)).map((s) => s.label);
  assert.deepEqual(current("/"), ["Meta"]);
  assert.deepEqual(current("/matchups"), ["Meta"]);
  assert.deepEqual(current("/archetypes/burn"), ["Archetypes"]);
  assert.deepEqual(current("/decks/317"), ["Archetypes"]);
  assert.deepEqual(current("/rogue"), ["Archetypes"]);
  assert.deepEqual(current("/cards/stifle"), ["Cards"]);
  assert.deepEqual(current("/build"), ["Build"]);
  assert.deepEqual(current("/budget"), ["Build"]);
  assert.deepEqual(current("/guide"), []);
});

test("sectionRoot: keeps shared sections like /budget and maps format-only pages cleanly", () => {
  assert.equal(sectionRoot("/budget"), "/budget");
  assert.equal(sectionRoot("/build"), "/build");
  assert.equal(sectionRoot("/xpoints"), "/");
  assert.equal(sectionRoot("/xpoints", "oldschool"), "/xpoints");
  assert.equal(sectionRoot("/regions"), "/archetypes");
  assert.equal(sectionRoot("/matchups"), "/archetypes");
  assert.equal(sectionRoot("/regions", "premodern"), "/regions");
  assert.equal(sectionRoot("/matchups", "premodern"), "/matchups");
  assert.equal(sectionRoot("/archetypes/burn"), "/archetypes");
  assert.equal(sectionRoot("/cards/lightning-bolt"), "/cards");
});

test("tabsFor: the tab row on a section's own pages only, never on a detail page or a one-page section", () => {
  assert.equal(tabsFor("premodern", "/trends")?.section.label, "Meta");
  assert.equal(tabsFor("premodern", "/trends")?.current.label, "Over time");
  assert.equal(tabsFor("premodern", "/rogue")?.current.label, "Rogue");
  assert.equal(tabsFor("oldschool", "/xpoints"), null); // a section of its own, no tab row
  assert.equal(tabsFor("oldschool", "/cards"), null);
  assert.equal(tabsFor("premodern", "/archetypes/burn"), null);
  assert.equal(tabsFor("premodern", "/events"), null);
  assert.equal(tabsFor("premodern", "/decks"), null);
  assert.equal(tabsFor("premodern", "/"), null); // the home page links them under its table
});
