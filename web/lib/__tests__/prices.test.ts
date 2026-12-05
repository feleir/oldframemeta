// Money formatting in either currency, and quantiles.
import test from "node:test";
import assert from "node:assert/strict";
import { money, quantile } from "../prices";

test("money: cents under 10, whole amounts with thousands separators above", () => {
  assert.equal(money(0.2, "eur"), "€0.20");
  assert.equal(money(9.999, "eur"), "€10.00");
  assert.equal(money(10, "eur"), "€10");
  assert.equal(money(14.4, "eur"), "€14");
  assert.equal(money(14.5, "eur"), "€15");
  assert.equal(money(1080, "eur"), "€1,080");
  assert.equal(money(0, "eur"), "€0.00");
});

test("money: the same rule in dollars", () => {
  assert.equal(money(0.2, "usd"), "$0.20");
  assert.equal(money(9.5, "usd"), "$9.50");
  assert.equal(money(342, "usd"), "$342");
  assert.equal(money(1244.4, "usd"), "$1,244");
});

test("money: missing or broken values show a dash", () => {
  for (const cur of ["eur", "usd"] as const) {
    assert.equal(money(null, cur), "–");
    assert.equal(money(undefined, cur), "–");
    assert.equal(money(NaN, cur), "–");
    assert.equal(money(Infinity, cur), "–");
  }
});

test("quantile interpolates linearly over a sorted array", () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([7], 0.1), 7);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([1, 2, 3, 4], 0), 1);
  assert.equal(quantile([1, 2, 3, 4], 1), 4);
  assert.equal(quantile([10, 20, 30, 40, 50], 0.1), 14);
  assert.equal(quantile([10, 20, 30, 40, 50], 0.9), 46);
});
