// The site's JSON forms refuse posts from other sites (lib/same-origin-post.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { sameOriginJsonPost } from "../same-origin-post";

const SITE = "https://oldframemeta.example";
const check = (headers: Record<string, string>) => sameOriginJsonPost({ headers: new Headers(headers) }, SITE)?.status ?? "ok";

test("JSON from the site's own origin, or the request's own host, goes on", () => {
  assert.equal(check({ "content-type": "application/json", origin: SITE }), "ok");
  assert.equal(check({ "content-type": "application/json; charset=utf-8", origin: SITE }), "ok");
  assert.equal(check({ "content-type": "application/json", origin: "http://localhost:3202", host: "localhost:3202" }), "ok");
  assert.equal(check({ "content-type": "application/json", origin: "https://oldframemeta.fly.dev", host: "oldframemeta.fly.dev" }), "ok");
});

test("other sites, no Origin, or another content type: 403", () => {
  assert.equal(check({ "content-type": "application/json", origin: "https://evil.example", host: "oldframemeta.example" }), 403);
  assert.equal(check({ "content-type": "application/json", origin: "https://oldframemeta.example.evil.com" }), 403);
  assert.equal(check({ "content-type": "application/json" }), 403);
  assert.equal(check({ "content-type": "application/json", origin: "null" }), 403);
  assert.equal(check({ "content-type": "text/plain", origin: SITE }), 403);
  assert.equal(check({ "content-type": "application/x-www-form-urlencoded", origin: SITE }), 403);
  assert.equal(check({ "content-type": "multipart/form-data; boundary=x", origin: SITE }), 403);
  assert.equal(check({ origin: SITE }), 403);
});
