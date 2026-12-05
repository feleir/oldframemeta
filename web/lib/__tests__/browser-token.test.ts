// Stateless HMAC-SHA256 browser session tokens (lib/browser-token.ts).
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import {
  BROWSER_COOKIE,
  BROWSER_TTL_S,
  browserCookieHeader,
  hasBrowserToken,
  issueBrowserToken,
  verifyBrowserToken,
} from "../browser-token";

const NOW = 1_765_000_000;
const SECRET = "test-signing-secret";
const SECRET_BUF = Buffer.from("buffer-signing-secret");

test("issueBrowserToken and verifyBrowserToken round-trip with string and Buffer secrets", () => {
  const token = issueBrowserToken(NOW, SECRET);
  assert.match(token, /^\d{10,12}\.[A-Za-z0-9_-]{24}$/);
  assert.equal(token.split(".")[0], String(NOW + BROWSER_TTL_S));
  assert.equal(verifyBrowserToken(token, NOW, SECRET), true);
  assert.equal(verifyBrowserToken(token, NOW + 1000, SECRET), true);

  const bufToken = issueBrowserToken(NOW, SECRET_BUF);
  assert.equal(verifyBrowserToken(bufToken, NOW, SECRET_BUF), true);
  assert.equal(verifyBrowserToken(bufToken, NOW, SECRET), false);
});

test("verifyBrowserToken enforces expiry strictly (exp > nowSec)", () => {
  const token = issueBrowserToken(NOW, SECRET);
  const exp = NOW + BROWSER_TTL_S;
  assert.equal(verifyBrowserToken(token, exp - 1, SECRET), true);
  assert.equal(verifyBrowserToken(token, exp, SECRET), false);
  assert.equal(verifyBrowserToken(token, exp + 1, SECRET), false);
});

test("verifyBrowserToken rejects tokens beyond the 60 s future-skew window", () => {
  // Issued 60 s ahead of verifier's clock: exp === now + TTL + 60 -> accepted.
  const withinSkew = issueBrowserToken(NOW + 60, SECRET);
  assert.equal(verifyBrowserToken(withinSkew, NOW, SECRET), true);

  // Issued 61 s ahead of verifier's clock: exp === now + TTL + 61 -> rejected.
  const pastSkew = issueBrowserToken(NOW + 61, SECRET);
  assert.equal(verifyBrowserToken(pastSkew, NOW, SECRET), false);

  // Even a validly signed far-future expiry (e.g. +1 year) is rejected.
  const farExp = String(NOW + 365 * 86_400);
  const farSig = createHmac("sha256", SECRET).update(farExp).digest("base64url").slice(0, 24);
  assert.equal(verifyBrowserToken(`${farExp}.${farSig}`, NOW, SECRET), false);
});

test("verifyBrowserToken rejects tampered signature, tampered timestamp, and malformed values", () => {
  const token = issueBrowserToken(NOW, SECRET);
  const [exp, sig] = token.split(".");

  // Tampered signature (flip one character while keeping valid base64url charset and length).
  const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  assert.equal(verifyBrowserToken(`${exp}.${flipped}`, NOW, SECRET), false);

  // Tampered timestamp with original signature.
  assert.equal(verifyBrowserToken(`${Number(exp) - 1}.${sig}`, NOW, SECRET), false);
  assert.equal(verifyBrowserToken(`${Number(exp) + 1}.${sig}`, NOW, SECRET), false);

  // Malformed shapes and types.
  for (const bad of [
    null,
    undefined,
    "",
    "not-a-token",
    `${exp}`,
    `${exp}.`,
    `.${sig}`,
    `${exp}.${sig.slice(0, 23)}`,
    `${exp}.${sig}A`,
    `${exp}.${sig}.extra`,
    ` ${token}`,
    `${token} `,
    `${exp}.${sig.slice(0, 23)}+`,
    `${exp}.${sig.slice(0, 23)}/`,
    `123456789.${sig}`, // 9 digits (too short)
    `1234567890123.${sig}`, // 13 digits (too long)
  ]) {
    assert.equal(verifyBrowserToken(bad, NOW, SECRET), false, `expected reject for ${JSON.stringify(bad)}`);
  }
});

test("verifyBrowserToken rejects tokens signed with a different secret", () => {
  const token = issueBrowserToken(NOW, SECRET);
  assert.equal(verifyBrowserToken(token, NOW, "other-secret"), false);
  assert.equal(verifyBrowserToken(token, NOW, `${SECRET}!`), false);
  assert.equal(verifyBrowserToken(token, NOW, ""), false);
});

test("hasBrowserToken reads ofm_s among multiple cookies and verifies it", () => {
  const token = issueBrowserToken(NOW, SECRET);
  assert.equal(hasBrowserToken({ headers: {} }, NOW, SECRET), false);
  assert.equal(hasBrowserToken({ headers: { cookie: "" } }, NOW, SECRET), false);
  assert.equal(hasBrowserToken({ headers: { cookie: "ofm_format=premodern; ofm_cur=eur" } }, NOW, SECRET), false);

  // Sole cookie, first, middle, and last among multiple cookies.
  assert.equal(hasBrowserToken({ headers: { cookie: `${BROWSER_COOKIE}=${token}` } }, NOW, SECRET), true);
  assert.equal(hasBrowserToken({ headers: { cookie: `${BROWSER_COOKIE}=${token}; ofm_format=oldschool` } }, NOW, SECRET), true);
  assert.equal(
    hasBrowserToken({ headers: { cookie: `ofm_format=premodern; ${BROWSER_COOKIE}=${token}; ofm_cur=usd` } }, NOW, SECRET),
    true,
  );
  assert.equal(hasBrowserToken({ headers: { cookie: `ofm_cur=eur; ${BROWSER_COOKIE}=${token}` } }, NOW, SECRET), true);

  // Similar cookie name must not match; expired or wrong-secret token must fail.
  assert.equal(hasBrowserToken({ headers: { cookie: `x${BROWSER_COOKIE}=${token}` } }, NOW, SECRET), false);
  assert.equal(hasBrowserToken({ headers: { cookie: `${BROWSER_COOKIE}=${token}` } }, NOW + BROWSER_TTL_S, SECRET), false);
  assert.equal(hasBrowserToken({ headers: { cookie: `${BROWSER_COOKIE}=${token}` } }, NOW, "wrong-secret"), false);
});

test("browserCookieHeader formats attributes with and without Secure", () => {
  const token = "1765021600.abcdefghijklmnopqrstuvwx";
  assert.equal(
    browserCookieHeader(token, false),
    `ofm_s=${token}; Path=/; Max-Age=21600; HttpOnly; SameSite=Lax`,
  );
  assert.equal(
    browserCookieHeader(token, true),
    `ofm_s=${token}; Path=/; Max-Age=21600; HttpOnly; SameSite=Lax; Secure`,
  );
});

test("default processSingleton secret round-trips without passing an explicit secret", () => {
  const token = issueBrowserToken(NOW);
  assert.equal(verifyBrowserToken(token, NOW), true);
  assert.equal(verifyBrowserToken(token, NOW + BROWSER_TTL_S), false);
});
