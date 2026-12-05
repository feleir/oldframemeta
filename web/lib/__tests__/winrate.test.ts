// Win rates: the interval, the 40-match floor and the comparison with 50%.
import test from "node:test";
import assert from "node:assert/strict";
import { MIN_MATCHES, rateRange, ratePct, vs50Words, winRate } from "../winrate";

const close = (a: number, b: number, eps = 5e-4) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("the interval is the Wilson interval (lib/conversion.ts), as the top-8 rates use", () => {
  // 8 of 10: 0.4902 – 0.9433 (Wilson, z = 1.96); 50 of 100: 0.4038 – 0.5962
  const w = winRate({ wins: 8, losses: 2 });
  close(w.p, 0.8);
  close(w.lo, 0.4902);
  close(w.hi, 0.9433);
  const h = winRate({ wins: 50, losses: 50 });
  close(h.lo, 0.4038);
  close(h.hi, 0.5962);
  assert.deepEqual([winRate({ wins: 0, losses: 0 }).lo, winRate({ wins: 0, losses: 0 }).hi], [0, 1]);
});

test("winRate counts matches, applies the floor and compares with 50%", () => {
  const thin = winRate({ wins: 20, losses: 10 });
  assert.equal(thin.matches, 30);
  assert.equal(thin.enough, false);
  assert.match(vs50Words(thin), /too few/);
  assert.equal(winRate({ wins: MIN_MATCHES, losses: 0 }).enough, true);
  assert.equal(winRate({ wins: 120, losses: 80 }).vs50, "above"); // 60% of 200: 53.1 – 66.5
  assert.equal(winRate({ wins: 80, losses: 120 }).vs50, "below");
  assert.equal(winRate({ wins: 105, losses: 95 }).vs50, "even");
  assert.equal(vs50Words(winRate({ wins: 105, losses: 95 })), "not distinguishable from 50%");
});

test("formatting", () => {
  assert.equal(ratePct(0.5416), "54.2%");
  assert.equal(rateRange({ lo: 0.4912, hi: 0.5921 }), "49.1–59.2%");
  assert.equal(rateRange({ lo: 0.4912, hi: 0.5921 }, 0), "49–59%");
});
