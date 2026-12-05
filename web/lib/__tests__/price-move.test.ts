// priceMove: now against before as a fraction, null without a before price.
import assert from "node:assert/strict";
import test from "node:test";
import { isPriceMove, priceMove } from "../price-move";

test("priceMove is now / before - 1", () => {
  assert.equal(priceMove(12.5, 10), 0.25);
  assert.equal(priceMove(5, 10), -0.5);
  assert.equal(priceMove(10, 10), 0);
  assert.equal(priceMove(0, 10), -1);
});

test("priceMove needs a before price", () => {
  assert.equal(priceMove(5, 0), null);
  assert.equal(priceMove(5, null), null);
  assert.equal(priceMove(null, 5), null);
  assert.equal(priceMove(undefined, undefined), null);
});

test("isPriceMove: the raw change, the same either way", () => {
  assert.equal(isPriceMove(priceMove(11, 10)!, 0.1), true);
  assert.equal(isPriceMove(priceMove(9, 10)!, 0.1), true);
  assert.equal(isPriceMove(priceMove(10.95, 10)!, 0.1), false);
  assert.equal(isPriceMove(priceMove(9.05, 10)!, 0.1), false);
});
