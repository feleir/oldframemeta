// Graceful HTML 503 / 429 refusal page (lib/busy-page.ts): browser vs RSC/plain detection,
// paper-theme HTML output, safe unfiltered links, and XSS escaping.
import assert from "node:assert/strict";
import { test } from "node:test";
import { busyBody, wantsHtml } from "../busy-page";

const BROWSER = { headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" } };
const RSC = { headers: { accept: "text/html", rsc: "1" } };
const CURL = { headers: { accept: "*/*" } };
const PLAIN = { headers: { accept: "text/plain" } };
const NO_ACCEPT = { headers: {} };

test("wantsHtml: true for browsers, false for RSC navigations, curl/plain and missing Accept", () => {
  assert.equal(wantsHtml(BROWSER), true);
  assert.equal(wantsHtml({ headers: { accept: "TEXT/HTML;q=0.9" } }), true);
  assert.equal(wantsHtml({ headers: { accept: "application/json, text/html" } }), true);
  assert.equal(wantsHtml(RSC), false);
  assert.equal(wantsHtml(CURL), false);
  assert.equal(wantsHtml(PLAIN), false);
  assert.equal(wantsHtml(NO_ACCEPT), false);
});

test("busyBody: non-HTML clients get text/plain with the untouched message", () => {
  const text = "Service busy, try again shortly.\n";
  for (const req of [RSC, CURL, PLAIN, NO_ACCEPT]) {
    assert.deepEqual(busyBody(req, { status: 503, text, retryAfterSec: 10, unfilteredHref: "/archetypes" }), {
      contentType: "text/plain; charset=utf-8",
      body: text,
    });
  }
});

test("busyBody: HTML browsers get a compact, self-contained paper-theme page with actions", () => {
  const res = busyBody(BROWSER, {
    status: 503,
    text: "  Too many queries in flight; please retry shortly.  ",
    retryAfterSec: 12,
    unfilteredHref: "/archetypes?format=oldschool&view=all",
  });
  assert.equal(res.contentType, "text/html; charset=utf-8");
  assert.ok(Buffer.byteLength(res.body, "utf8") < 2500, `expected <2.5 KB, got ${Buffer.byteLength(res.body, "utf8")}`);
  assert.match(res.body, /^<!DOCTYPE html><html lang="en">/);
  assert.ok(res.body.includes("<h1>Old Frame Meta is busy</h1>"));
  assert.ok(res.body.includes("HTTP 503"));
  assert.ok(res.body.includes("<p>Too many queries in flight; please retry shortly.</p>"));
  assert.ok(res.body.includes("Try again in about 12 seconds."));
  assert.ok(res.body.includes("Try again</a>"));
  assert.ok(res.body.includes('href="/archetypes?format=oldschool&amp;view=all">Open unfiltered page</a>'));
  assert.ok(res.body.includes('href="/">Back to home</a>'));
  // Paper theme light/dark colours, no external resources, no forbidden glyphs.
  for (const token of ["#f5f1e8", "#1c1917", "#12110f", "#e7e5e4", "prefers-color-scheme:dark"]) {
    assert.ok(res.body.includes(token), `missing theme token ${token}`);
  }
  assert.doesNotMatch(res.body, /https?:\/\//i, "no external URLs");
  assert.doesNotMatch(res.body, /[→←↑↓↗≈≥⊘ⓘ▲▼■]/, "no forbidden glyphs");
});

test("busyBody: retryAfterSec singular/omitted and no unfilteredHref", () => {
  const one = busyBody(BROWSER, { status: 429, text: "Rate limited.", retryAfterSec: 0.4 });
  assert.ok(one.body.includes("HTTP 429"));
  assert.ok(one.body.includes("Try again in about 1 second."));
  assert.ok(!one.body.includes("Open unfiltered page"));
  assert.ok(one.body.includes('href="/">Back to home</a>'));

  const none = busyBody(BROWSER, { status: 503, text: "Busy.", retryAfterSec: 0 });
  assert.ok(!none.body.includes("Try again in about"));
});

test("busyBody: escapes HTML in text and rejects unsafe unfilteredHref values", () => {
  const xss = `<script>alert("xss")</script> & 'single'`;
  const res = busyBody(BROWSER, { status: 503, text: xss, unfilteredHref: "/decks?q=a&b=c" });
  assert.ok(!res.body.includes("<script>"));
  assert.ok(res.body.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;single&#39;"));
  assert.ok(res.body.includes('href="/decks?q=a&amp;b=c">Open unfiltered page</a>'));

  for (const bad of ["https://evil.com/x", "//evil.com/x", "javascript:alert(1)", "/\\evil.com", "/ok\nSet-Cookie: a=1", "relative/path", "", null]) {
    const out = busyBody(BROWSER, { status: 503, text: "Busy", unfilteredHref: bad });
    assert.ok(!out.body.includes("Open unfiltered page"), `unsafe href must be ignored: ${String(bad)}`);
    assert.ok(!out.body.includes("evil.com"));
    assert.ok(!out.body.includes("javascript:"));
  }

  // Quotes/angle brackets inside a relative path are percent-encoded by URL normalization and HTML-escaped.
  const tricky = busyBody(BROWSER, { status: 503, text: "Busy", unfilteredHref: '/decks/" onclick="alert(1)' });
  assert.ok(!tricky.body.includes('onclick="alert(1)'));
});
