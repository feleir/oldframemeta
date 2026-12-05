import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalHost } from "../canonical";

test("www and fly.dev redirect to the custom domain", () => {
  assert.equal(canonicalHost("www.oldframemeta.com", "oldframemeta.com"), "oldframemeta.com");
  assert.equal(canonicalHost("oldframemeta.fly.dev", "oldframemeta.com"), "oldframemeta.com");
  assert.equal(canonicalHost("WWW.OldFrameMeta.com:443", "oldframemeta.com"), "oldframemeta.com");
});

test("the canonical host itself and internal hosts are left alone", () => {
  assert.equal(canonicalHost("oldframemeta.com", "oldframemeta.com"), null);
  assert.equal(canonicalHost("172.19.0.2:3000", "oldframemeta.com"), null); // Fly health check
  assert.equal(canonicalHost("localhost:3000", "oldframemeta.com"), null);
  assert.equal(canonicalHost(null, "oldframemeta.com"), null);
});

test("no redirect while the site still lives on fly.dev", () => {
  assert.equal(canonicalHost("oldframemeta.fly.dev", "oldframemeta.fly.dev"), null);
  assert.equal(canonicalHost("www.oldframemeta.com", "oldframemeta.fly.dev"), null);
});
