import assert from "node:assert/strict";
import test from "node:test";
import { GUIDES, guideFor } from "../archetype-guides";
import { slugify } from "../slug";

test("every guide is keyed by a slug and says each part", () => {
  for (const [slug, g] of Object.entries(GUIDES)) {
    assert.equal(slugify(slug), slug, `${slug} is not a slug`);
    for (const part of [g.plan, g.wins, g.watch]) assert.ok(part.length > 20 && part.endsWith("."), `${slug}: ${part}`);
  }
  assert.ok(GUIDES[slugify("Full English Breakfast")]);
  assert.equal(guideFor("oldschool", "burn"), null); // Premodern notes only
  assert.equal(guideFor("premodern", "burn")?.difficulty, "easy");
});
