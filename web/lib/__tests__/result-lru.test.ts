import assert from "node:assert/strict";
import { test } from "node:test";
import { clearStore, entryCost, newStore, sameLimits, storeGet, storePut, storeSize } from "../result-lru";

const LIMITS = { smallRows: 10, smallCost: 30, bigCost: 100, maxResult: 60 };
const rows = (n: number) => Array.from({ length: n }, (_, i) => i);
const wide = (n: number, fields: number) => Array.from({ length: n }, () => Object.fromEntries(Array.from({ length: fields }, (_, i) => [`f${i}`, i])));

test("an entry costs its rows weighed by width, and its key", () => {
  assert.equal(entryCost("k", 5), 6);
  assert.equal(entryCost("x".repeat(3000), 5), 15);
  assert.equal(entryCost("k", 10, 10), 11); // up to 10 fields: a unit a row
  assert.equal(entryCost("k", 10, 20), 21); // 20 fields: two
  assert.equal(entryCost("k", 10, 16), 17);
  const s = newStore(LIMITS);
  storePut(s, "w", wide(20, 20), 0, s.generation);
  assert.equal(storeSize(s).big.cost, 41);
});

test("big results do not push small ones out", () => {
  const s = newStore(LIMITS);
  storePut(s, "extras", rows(5), 0, 0);
  for (let i = 0; i < 20; i++) storePut(s, `lists ${i}`, rows(50), 0, 0);
  assert.deepEqual(storeGet(s, "extras", 1, 1000), rows(5));
  assert.equal(storeGet(s, "lists 0", 1, 1000), undefined); // the big tier dropped its oldest
  assert.deepEqual(storeGet(s, "lists 19", 1, 1000), rows(50));
  assert.ok(storeSize(s).big.cost <= LIMITS.bigCost);
});

test("each tier drops its least recently used entries first", () => {
  const s = newStore(LIMITS);
  for (const k of ["a", "b", "c"]) storePut(s, k, rows(8), 0, 0); // 9 each: 27 of 30
  storeGet(s, "a", 1, 1000); // a is now the most recently used
  storePut(s, "d", rows(8), 2, 0); // 36: b goes
  assert.equal(storeGet(s, "b", 3, 1000), undefined);
  for (const k of ["a", "c", "d"]) assert.ok(storeGet(s, k, 3, 1000));
  assert.equal(storeSize(s).small.cost, 27);
});

test("too big results are not kept; an expired entry is dropped with its cost; a new result replaces the old", () => {
  const s = newStore(LIMITS);
  storePut(s, "huge", rows(61), 0, 0);
  assert.equal(storeGet(s, "huge", 0, 1000), undefined);
  storePut(s, "k", rows(3), 0, 0);
  assert.equal(storeGet(s, "k", 1000, 1000), undefined);
  assert.deepEqual(storeSize(s).small, { entries: 0, cost: 0 });
  storePut(s, "k", rows(3), 1000, 0);
  storePut(s, "k", rows(20), 1000, 0); // now big: gone from the small tier
  assert.deepEqual(storeSize(s), { small: { entries: 0, cost: 0 }, big: { entries: 1, cost: 21 } });
});

test("a data load: clear empties both tiers, forgets queries in flight, and refuses rows of the old generation", () => {
  const s = newStore(LIMITS);
  const g = s.generation;
  storePut(s, "k", rows(3), 0, g);
  s.inflight.set("q", Promise.resolve([]));
  clearStore(s);
  assert.deepEqual(storeSize(s), { small: { entries: 0, cost: 0 }, big: { entries: 0, cost: 0 } });
  assert.equal(s.inflight.size, 0);
  assert.equal(s.generation, g + 1);
  storePut(s, "q", rows(3), 1, g); // a query begun before the load
  assert.equal(storeGet(s, "q", 1, 1000), undefined);
  storePut(s, "q", rows(3), 1, s.generation);
  assert.deepEqual(storeGet(s, "q", 1, 1000), rows(3));
});

test("a store kept across a reload is remade when its limits differ", () => {
  assert.equal(sameLimits(newStore(LIMITS), { ...LIMITS }), true);
  assert.equal(sameLimits(newStore(LIMITS), { ...LIMITS, smallCost: 31 }), false);
  assert.equal(sameLimits(undefined, LIMITS), false);
  assert.equal(sameLimits({} as never, LIMITS), false);
});
