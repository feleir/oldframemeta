import assert from "node:assert/strict";
import { test } from "node:test";
import { answeredView, ownReferer, pageViewOf, pvLine, summaryLine } from "../pageviews";

const UA = { "user-agent": "Mozilla/5.0 (Macintosh) Safari/605" };

test("a page view keeps the path and the parameter names, not their values", () => {
  assert.deepEqual(pageViewOf("GET", "/archetypes/burn?from=2026-01&card=Fireblast&format=oldschool", UA), {
    path: "/archetypes/burn",
    params: ["card", "from"],
    format: "oldschool",
    kind: "page",
    bot: false,
    fetchSite: "-",
    ownRef: false,
  });
});

test("how a view arrived: Sec-Fetch-Site and a referer on this site, yes or no only", () => {
  const nav = pageViewOf("GET", "/decks?card=Fireblast&_rsc=x", {
    ...UA,
    rsc: "1",
    host: "oldframemeta.com",
    referer: "https://oldframemeta.com/archetypes?card=Fireblast",
    "sec-fetch-site": "same-origin",
  })!;
  assert.deepEqual([nav.kind, nav.fetchSite, nav.ownRef], ["nav", "same-origin", true]);
  assert.equal(pvLine(200, nav, "miss", 412), "pv 200 nav user - /decks card miss 412ms sfs=same-origin ref=yes");
  const typed = pageViewOf("GET", "/decks?card=Fireblast&cur=eur", { ...UA, host: "oldframemeta.com", "sec-fetch-site": "none" })!;
  assert.equal(pvLine(200, typed, "hit", 3), "pv 200 page user - /decks card,cur hit 3ms sfs=none ref=no");
  const elsewhere = pageViewOf("GET", "/", { ...UA, host: "oldframemeta.com", referer: "https://example.com/x", "sec-fetch-site": "cross-site" })!;
  assert.deepEqual([elsewhere.fetchSite, elsewhere.ownRef], ["cross-site", false]);
  assert.equal(pageViewOf("GET", "/", { ...UA, "sec-fetch-site": "Something Odd" })!.fetchSite, "other");
  assert.equal(ownReferer("https://www.oldframemeta.com/", "oldframemeta.com"), true);
  assert.equal(ownReferer("http://localhost:3000/a", "localhost:3000"), true);
  assert.equal(ownReferer("https://oldframemeta.com.evil.example/", "oldframemeta.com"), false);
  assert.equal(ownReferer("not a url", "oldframemeta.com"), false);
  assert.equal(ownReferer("https://oldframemeta.com/", ""), false);
});

test("assets, the API, prefetches and non-GET requests are not views", () => {
  assert.equal(pageViewOf("GET", "/_next/static/chunks/a.js", UA), null);
  assert.equal(pageViewOf("GET", "/api/health", UA), null);
  assert.equal(pageViewOf("GET", "/icon.svg", UA), null);
  assert.equal(pageViewOf("POST", "/about", UA), null);
  assert.equal(pageViewOf("GET", "/budget", { ...UA, rsc: "1", "next-router-prefetch": "1" }), null);
});

test("client navigations and bots are marked", () => {
  assert.equal(pageViewOf("GET", "/budget?_rsc=abc", { ...UA, rsc: "1" })?.kind, "nav");
  assert.deepEqual(pageViewOf("GET", "/budget?_rsc=abc", { ...UA, rsc: "1" })?.params, []);
  assert.equal(pageViewOf("GET", "/", { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" })?.bot, true);
  assert.equal(pageViewOf("GET", "/", {})?.bot, true);
  // The page cache re-rendering a page for itself is not a person's view; that is decided from its answer
  // (x-page-cache: revalidate, given only to a verified request), never from a header anyone can send.
  const asked = pageViewOf("GET", "/", { ...UA, "x-page-cache-revalidate": "guess" })!;
  assert.equal(asked.bot, false);
  assert.equal(answeredView(asked, "revalidate").bot, true);
  assert.equal(answeredView(asked, "hit").bot, false);
  assert.equal(answeredView(asked, "-").bot, false);
});

test("summary line lists the most viewed paths first", () => {
  const line = summaryLine(new Date("2026-11-06T10:00:00Z"), new Map([["/budget", 3], ["/", 5], ["/cards/fireblast", 3]]), 7);
  assert.equal(line, "pv-summary since=2026-11-06T10:00Z views=11 bots=7 top=/:5,/budget:3,/cards/fireblast:3");
});
