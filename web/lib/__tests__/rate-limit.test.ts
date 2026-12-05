import assert from "node:assert/strict";
import { test } from "node:test";
import { TokenBuckets } from "../rate-limit";

test("a bucket allows its burst, then one per interval", () => {
  let now = 0;
  const b = new TokenBuckets({ burst: 3, everyMs: 1000, now: () => now });
  assert.deepEqual([b.take("a"), b.take("a"), b.take("a"), b.take("a")], [true, true, true, false]);
  assert.equal(b.take("b"), true); // per key
  now = 999;
  assert.equal(b.take("a"), false);
  now = 2000; // two intervals since the bucket emptied
  assert.deepEqual([b.take("a"), b.take("a"), b.take("a")], [true, true, false]);
  now = 100_000; // refills to the burst, not beyond
  assert.deepEqual([b.take("a"), b.take("a"), b.take("a"), b.take("a")], [true, true, true, false]);
});

test("the number of keys is bounded, least recently used out first", () => {
  const b = new TokenBuckets({ burst: 1, everyMs: 1e9, maxKeys: 2, now: () => 0 });
  b.take("a");
  b.take("b");
  b.take("c"); // "a" goes
  assert.equal(b.size, 2);
  assert.equal(b.take("a"), true); // a fresh bucket again
  assert.equal(b.take("c"), false);
});
