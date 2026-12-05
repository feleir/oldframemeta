import assert from "node:assert/strict";
import test from "node:test";
import { conversionOf, conversions, CONV_MIN_ENTRIES, intervalText, wilson } from "../conversion";

const near = (a: number, b: number, eps = 5e-4) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test("Wilson interval: values worked by hand", () => {
  // 30 of 130 at 95%: 0.1667–0.3103 (the score interval worked by hand).
  const [lo, hi] = wilson(30, 130);
  near(lo, 0.1667);
  near(hi, 0.3103);
  // 1 of 10: 0.0179–0.4042.
  const [a, b] = wilson(1, 10);
  near(a, 0.0179);
  near(b, 0.4042);
});

test("Wilson interval: the ends stay exact and inside 0..1", () => {
  const [lo0, hi0] = wilson(0, 12);
  assert.equal(lo0, 0);
  near(hi0, 0.2425);
  const [lo1, hi1] = wilson(12, 12);
  assert.equal(hi1, 1);
  near(lo1, 0.7575);
  assert.deepEqual(wilson(0, 0), [0, 1]);
  // Narrower with more entries, around the same rate.
  const small = wilson(5, 20);
  const big = wilson(50, 200);
  assert.ok(big[1] - big[0] < small[1] - small[0]);
});

test("conversion against the field's rate", () => {
  // Field: 100 of 400 entries made the top 8 (25%).
  const c = conversions(
    [
      { aid: 1, entries: 200, top8: 80 }, // 40%: interval 33–47%, above 25%
      { aid: 2, entries: 150, top8: 15 }, // 10%: interval 6–16%, below
      { aid: 3, entries: 40, top8: 4 }, // 10% of 40: 4–23%, below as well (23% < 25%)
      { aid: null, entries: 10, top8: 1 }, // too few to show
    ],
    7,
  );
  assert.equal(c.events, 7);
  assert.equal(c.entries, 400);
  assert.equal(c.top8, 100);
  near(c.rate!, 0.25);
  assert.equal(c.by.get("1")!.vsField, "above");
  assert.equal(c.by.get("2")!.vsField, "below");
  assert.equal(c.by.get("null")!.enough, false);
  assert.equal(c.by.get("1")!.enough, true);
  assert.equal(intervalText(c.by.get("1")!), "33–47%");
});

test("a rate whose interval covers the field's is 'within'", () => {
  const c = conversionOf(6, 24, 0.25);
  assert.equal(c.vsField, "within");
  assert.equal(c.rate, 0.25);
  assert.equal(c.enough, 24 >= CONV_MIN_ENTRIES);
  // No qualifying events: no baseline.
  assert.equal(conversions([], 0).rate, null);
  // Postgres counts may come back as strings; they are read as numbers.
  const s = conversions([{ aid: 1, entries: "20" as unknown as number, top8: "5" as unknown as number }], 1);
  assert.equal(s.entries, 20);
  assert.equal(s.by.get("1")!.rate, 0.25);
});
