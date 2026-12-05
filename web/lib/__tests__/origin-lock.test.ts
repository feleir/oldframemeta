import assert from "node:assert/strict";
import { test } from "node:test";
import { originAllowed } from "../origin-lock";

const base = { lock: true, secret: "s3cret", given: undefined as string | undefined, remote: "fdaa::1", url: "/archetypes" };

test("origin lock off, or no secret configured: everything passes", () => {
  assert.equal(originAllowed({ ...base, lock: false }), true);
  assert.equal(originAllowed({ ...base, secret: undefined }), true);
});

test("origin lock on: only Cloudflare's header passes", () => {
  assert.equal(originAllowed(base), false);
  assert.equal(originAllowed({ ...base, given: "wrong" }), false);
  assert.equal(originAllowed({ ...base, given: "s3cret" }), true);
  assert.equal(originAllowed({ ...base, given: " s3cret " }), true);
});

test("origin lock on: Fly's health check and the machine's own warm-up pass without it", () => {
  assert.equal(originAllowed({ ...base, url: "/api/health" }), true);
  assert.equal(originAllowed({ ...base, url: "/api/health?x=1" }), true);
  assert.equal(originAllowed({ ...base, url: "/api/healthz" }), false);
  for (const remote of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) assert.equal(originAllowed({ ...base, remote }), true);
  assert.equal(originAllowed({ ...base, remote: "10.0.0.1" }), false);
});

test("origin lock rotation: accepts either current or previous secret", () => {
  assert.equal(originAllowed({ ...base, secret: "new-secret", prevSecret: "old-secret", given: "new-secret" }), true);
  assert.equal(originAllowed({ ...base, secret: "new-secret", prevSecret: "old-secret", given: "old-secret" }), true);
  assert.equal(originAllowed({ ...base, secret: "new-secret", prevSecret: "old-secret", given: " old-secret " }), true);
  assert.equal(originAllowed({ ...base, secret: "new-secret", prevSecret: "old-secret", given: "other" }), false);
  assert.equal(originAllowed({ ...base, secret: "new-secret", prevSecret: "old-secret", given: undefined }), false);
});
