// Two-proportion z-test: zero counts, equal shares and the 95% threshold.
import test from "node:test";
import assert from "node:assert/strict";
import { isSignificant, twoProportionZ } from "../stats";

test("zero totals give z = 0 and are never significant", () => {
  assert.equal(twoProportionZ(0, 0, 5, 100), 0);
  assert.equal(twoProportionZ(5, 100, 0, 0), 0);
  assert.equal(isSignificant(0, 0, 0, 0), false);
});

test("equal shares give z = 0", () => {
  assert.equal(twoProportionZ(10, 100, 20, 200), 0);
  assert.equal(isSignificant(10, 100, 20, 200), false);
});

test("a share of 0 or 100 everywhere has no spread and is not significant", () => {
  assert.equal(twoProportionZ(0, 100, 0, 200), 0);
  assert.equal(twoProportionZ(100, 100, 200, 200), 0);
});

test("the sign follows the direction of the change (B vs A)", () => {
  assert.ok(twoProportionZ(50, 1000, 80, 1000) > 0);
  assert.ok(twoProportionZ(80, 1000, 50, 1000) < 0);
  assert.equal(twoProportionZ(50, 1000, 80, 1000), -twoProportionZ(80, 1000, 50, 1000));
});

test("the 95% threshold is |z| >= 1.96", () => {
  // 5% -> 8% of 1000: z ≈ 2.72
  assert.ok(Math.abs(twoProportionZ(50, 1000, 80, 1000)) > 1.96);
  assert.equal(isSignificant(50, 1000, 80, 1000), true);
  assert.equal(isSignificant(80, 1000, 50, 1000), true);
  // 5% -> 6.5% of 1000: z ≈ 1.44
  assert.ok(Math.abs(twoProportionZ(50, 1000, 65, 1000)) < 1.96);
  assert.equal(isSignificant(50, 1000, 65, 1000), false);
  // the same change on a bigger sample becomes significant
  assert.equal(isSignificant(500, 10000, 650, 10000), true);
});

test("a custom threshold is honoured", () => {
  assert.equal(isSignificant(50, 1000, 65, 1000, 1.0), true);
  assert.equal(isSignificant(50, 1000, 80, 1000, 3.0), false);
});
