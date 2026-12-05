import assert from "node:assert/strict";
import { test } from "node:test";
import { priceTicks } from "../price-ticks";

test("price ticks: a round step, at most six ticks, covering the range", () => {
  assert.deepEqual(priceTicks(38, 46), [38, 40, 42, 44, 46]);
  assert.deepEqual(priceTicks(0, 1.2), [0, 0.25, 0.5, 0.75, 1, 1.25]);
  const t = priceTicks(10000, 13617);
  assert.ok(t.length <= 6 && t[0] <= 10000 && t[t.length - 1] >= 13617, String(t));
});
