// Rate limits of the expensive endpoints (lib/api-limits.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS, allow, limitRequest, retryAfterOf, tooMany } from "../api-limits";

test("a client past its budget is refused; another client is not", () => {
  const ip = "198.51.100.40";
  let ok = 0;
  for (let i = 0; i < LIMITS.build.burst + 5; i++) if (allow("build", ip)) ok++;
  assert.equal(ok, LIMITS.build.burst);
  assert.equal(allow("build", "198.51.100.41"), true);
});

test("routes answer 429 with Retry-After, not cached", async () => {
  const headers = new Headers({ "fly-client-ip": "198.51.100.50", "x-forwarded-for": "1.2.3.4" });
  let refused: Response | null = null;
  for (let i = 0; i <= LIMITS.buildCards.burst && !refused; i++) refused = limitRequest("buildCards", { headers });
  assert.ok(refused);
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("retry-after"), String(retryAfterOf("buildCards")));
  assert.equal(refused.headers.get("cache-control"), "no-store");
  // Another endpoint's budget is its own.
  assert.equal(limitRequest("rulesets", { headers }), null);
  assert.equal(limitRequest("search", { headers }), null);
  assert.equal(tooMany("build").status, 429);
  assert.equal(retryAfterOf("build"), 2);
  assert.equal(retryAfterOf("search"), 1);
});
