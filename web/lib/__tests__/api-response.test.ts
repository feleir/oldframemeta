// The API routes' JSON answers: cacheable, and the uncached 503 of a failed query.
import assert from "node:assert/strict";
import test from "node:test";
import { DATA_CACHE, DATA_MODES, PERSONAL, jsonCached, modeCache, unavailable, type ModeKey } from "../api-response";

test("modeCache: public only when the URL names the format, currency and CE the answer reads", () => {
  assert.deepEqual(DATA_MODES, ["format", "cur", "ce"]); // the data routes read every choice
  const at = (q: string, keys: readonly ModeKey[] = DATA_MODES) => modeCache({ url: `http://x/api/build?${q}` }, keys);
  assert.equal(at("arch=burn&format=premodern&cur=eur"), DATA_CACHE); // Premodern has no CE choice
  assert.equal(at("arch=burn&format=oldschool&cur=usd&ce=1"), DATA_CACHE);
  assert.equal(at("arch=burn&format=oldschool&cur=usd"), PERSONAL); // CE from the cookie
  assert.equal(at("arch=burn&cur=eur"), PERSONAL); // format from the cookie or Referer
  assert.equal(at("arch=burn&format=premodern"), PERSONAL); // currency from the cookie
  assert.equal(at("format=bogus&cur=eur"), PERSONAL);
  assert.equal(at("format=oldschool", ["format"]), DATA_CACHE);
  assert.equal(modeCache({ url: "http://x/api/search?q=bolt" }, ["format"], "public, max-age=300"), PERSONAL);
  assert.equal(modeCache({ url: "http://x/api/search?q=bolt&format=premodern" }, ["format"], "public, max-age=300"), "public, max-age=300");
});

test("jsonCached: JSON with the cache header and status", async () => {
  const r = jsonCached({ a: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), DATA_CACHE);
  assert.deepEqual(await r.json(), { a: 1 });
  const nf = jsonCached({ error: "unknown archetype" }, "public, max-age=300", 404);
  assert.equal(nf.status, 404);
  assert.equal(nf.headers.get("cache-control"), "public, max-age=300");
});

test("unavailable: a 503 with error, the body's defaults, not cached, logged", async () => {
  const logged: unknown[][] = [];
  const error = console.error;
  console.error = (...a: unknown[]) => void logged.push(a);
  try {
    const r = unavailable("search", new Error("database busy"), { cards: [], archetypes: [] });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual(await r.json(), { cards: [], archetypes: [], error: "unavailable" });
  } finally {
    console.error = error;
  }
  assert.deepEqual(logged, [["search:", "database busy"]]);
});
