// Archetype slugs. The cases are shared with the scraper (scraper/tests/test_util.py reads the same fixture), so
// the site's slugify and scraper/util.py slugify agree on each.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { slugify } from "../slug";

const { cases } = JSON.parse(readFileSync(new URL("./fixtures/slug-cases.json", import.meta.url), "utf-8")) as {
  cases: { name: string; slug: string }[];
};

test("slugify lower-cases, strips accents, apostrophes and leading or trailing punctuation, and joins the rest with single dashes", () => {
  assert.ok(cases.length >= 10);
  for (const { name, slug } of cases) assert.equal(slugify(name), slug, name);
});
