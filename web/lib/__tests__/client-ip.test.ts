import assert from "node:assert/strict";
import { test } from "node:test";
import { clientIp, clientIpOfHeaders, clientTagOf, fromCloudflare, trustedClientIp } from "../client-ip";

const req = (headers: Record<string, string>, remoteAddress = "10.0.0.1") => ({ headers, socket: { remoteAddress } }) as unknown as Parameters<typeof clientIp>[0];

test("Fly-Client-IP, else the socket; headers anyone can write are not read", () => {
  assert.equal(clientIp(req({ "fly-client-ip": "203.0.113.7" }), ""), "203.0.113.7");
  assert.equal(clientIp(req({ "cf-connecting-ip": "198.51.100.1", "x-forwarded-for": "198.51.100.2" }), ""), "10.0.0.1");
});

test("CF-Connecting-IP only with the origin secret (set and matching)", () => {
  const h = { "fly-client-ip": "172.70.1.1", "cf-connecting-ip": "198.51.100.1" };
  assert.equal(clientIp(req(h), ""), "172.70.1.1"); // no secret configured: never trusted
  assert.equal(clientIp(req({ ...h, "x-origin-secret": "s3cret" }), ""), "172.70.1.1");
  assert.equal(clientIp(req({ ...h, "x-origin-secret": "wrong!" }), "s3cret"), "172.70.1.1");
  assert.equal(clientIp(req(h), "s3cret"), "172.70.1.1");
  assert.equal(clientIp(req({ ...h, "x-origin-secret": "s3cret" }), "s3cret"), "198.51.100.1");
  assert.equal(clientIp(req({ ...h, "cf-connecting-ip": "not-an-ip", "x-origin-secret": "s3cret" }), "s3cret"), "172.70.1.1");
  assert.equal(fromCloudflare("", ""), false);
  assert.equal(fromCloudflare("a", "ab"), false);
});

test("route handlers: Headers; X-Forwarded-For is never read", () => {
  assert.equal(clientIpOfHeaders(new Headers({ "x-forwarded-for": "6.6.6.6" }), ""), "unknown");
  assert.equal(clientIpOfHeaders(new Headers({ "fly-client-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6" }), ""), "203.0.113.7");
  assert.equal(clientIpOfHeaders(new Headers({ "fly-client-ip": "172.70.1.1", "cf-connecting-ip": "2001:db8::1", "x-origin-secret": "k" }), "k"), "2001:db8::1");
});

test("client tags are salted per day: stable within a day, different across days", () => {
  const day1 = new Date("2026-11-16T10:00:00Z");
  const a = clientTagOf("203.0.113.7", day1);
  assert.match(a, /^c[0-9a-f]{6}$/);
  assert.equal(clientTagOf("203.0.113.7", new Date("2026-11-16T23:00:00Z")), a);
  assert.notEqual(clientTagOf("203.0.113.8", day1), a);
  // An unsalted hash of the address would be the same every day (and reversible by brute force).
  const next = clientTagOf("203.0.113.7", new Date("2026-11-17T01:00:00Z"));
  assert.notEqual(next, a); // 1 in 16M chance of a false failure
});

test("trustedClientIp: only with the configured origin secret", () => {
  assert.equal(trustedClientIp({ headers: { "x-origin-secret": "s3cret" } }, "s3cret"), true);
  assert.equal(trustedClientIp({ headers: { "x-origin-secret": "wrong" } }, "s3cret"), false);
  assert.equal(trustedClientIp({ headers: {} }, "s3cret"), false);
  assert.equal(trustedClientIp({ headers: { "x-origin-secret": "s3cret" } }, undefined), false);
});

test("ORIGIN_SECRET_PREV rotation: accepts either current or previous secret", () => {
  const h = { "fly-client-ip": "172.70.1.1", "cf-connecting-ip": "198.51.100.1" };
  assert.equal(fromCloudflare("new-key", "new-key", "old-key"), true);
  assert.equal(fromCloudflare("old-key", "new-key", "old-key"), true);
  assert.equal(fromCloudflare("wrong", "new-key", "old-key"), false);
  assert.equal(fromCloudflare("", "new-key", ""), false);
  assert.equal(clientIp(req({ ...h, "x-origin-secret": "old-key" }), "new-key", "old-key"), "198.51.100.1");
  assert.equal(clientIpOfHeaders(new Headers({ ...h, "x-origin-secret": "old-key" }), "new-key", "old-key"), "198.51.100.1");
  assert.equal(trustedClientIp({ headers: { "x-origin-secret": "old-key" } }, "new-key", "old-key"), true);
});
