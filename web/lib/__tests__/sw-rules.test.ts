// The service worker's rules (public/sw-rules.js, plain JavaScript the worker loads with importScripts).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { NEXT_DYNAMIC_CACHE_CONTROL } from "../page-cache-rules";
import { CE_COOKIE, CURRENCY_COOKIE, FORMAT_COOKIE, requestMode } from "../request-mode";
import { SW_CACHES } from "../sw-caches";

const R = createRequire(import.meta.url)("../../public/sw-rules.js");
const O = "https://oldframemeta.com";
const nav = (path: string, headers: Record<string, string> = {}, extra: Record<string, string> = {}) => R.classify({ url: O + path, method: "GET", mode: "navigate", headers, ...extra }, O);
const html = (h: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({ status: 200, ok: true, type: "basic", redirected: false, headers: { "content-type": "text/html; charset=utf-8", ...h }, ...extra });

test("what is kept: static files, the shell, the builder, deck pages", () => {
  assert.equal(R.classify({ url: `${O}/_next/static/chunks/a1b2.js`, method: "GET", mode: "no-cors", headers: {} }, O), "static");
  assert.equal(R.classify({ url: `${O}/_next/static/media/font.woff2`, method: "GET", mode: "cors", headers: {} }, O), "static");
  // Unhashed files keep their URL across deploys: stale-while-revalidate ("asset"), never cache first for good.
  assert.equal(R.classify({ url: `${O}/icons/icon-192.png`, method: "GET", mode: "no-cors", headers: {} }, O), "asset");
  assert.equal(R.classify({ url: `${O}/manifest.webmanifest`, method: "GET", mode: "cors", headers: {} }, O), "asset");
  assert.equal(R.classify({ url: `${O}/icon.svg`, method: "GET", mode: "no-cors", headers: {} }, O), "asset");
  assert.equal(R.classify({ url: `${O}/apple-icon.png`, method: "GET", mode: "no-cors", headers: {} }, O), "asset");
  assert.equal(nav("/table"), "shell");
  assert.equal(nav("/offline"), "shell");
  assert.equal(nav("/build?deck=4"), "build");
  assert.equal(nav("/decks/123"), "page");
  assert.equal(nav("/decks/123?format=oldschool"), "page");
});

test("what is never kept: the API, other pages, other origins, non-GET", () => {
  for (const p of ["/api/build/cards?n=x", "/api/health", "/API/health"]) assert.equal(nav(p), null, p);
  assert.equal(nav("/"), null);
  assert.equal(nav("/archetypes/burn"), null);
  assert.equal(nav("/decks/123/opengraph-image"), null);
  assert.equal(nav("/decks"), null);
  assert.equal(R.classify({ url: "https://cards.scryfall.io/x.jpg", method: "GET", mode: "no-cors", headers: {} }, O), null);
  assert.equal(nav("/table", {}, { method: "POST" }), null);
  // A page fetched by script (not a navigation) is left alone: the worker only answers navigations with HTML.
  assert.equal(R.classify({ url: `${O}/decks/123`, method: "GET", mode: "cors", headers: {} }, O), null);
});

test("Next.js router requests (RSC) are never answered with a page's HTML nor kept as one", () => {
  assert.equal(nav("/decks/123", { RSC: "1" }), null);
  assert.equal(nav("/decks/123?_rsc=abc"), null);
  assert.equal(nav("/table", { "Next-Router-Prefetch": "1" }), null);
  assert.equal(nav("/build", { "next-router-state-tree": "%5B%5D" }), null);
  assert.equal(R.classify({ url: `${O}/_next/static/chunks/x.js?_rsc=1`, method: "GET", mode: "cors", headers: {} }, O), null);
  // And an RSC payload that somehow reached the store is refused by its content type.
  assert.equal(R.storable(html({ "content-type": "text/x-component" }), "page"), false);
});

test("cache keys: no fragment; the shell and the builder without their query", () => {
  assert.equal(R.keyOf(`${O}/table?x=1#d=4+Bolt`, "shell"), `${O}/table`);
  assert.equal(R.keyOf(`${O}/build?deck=3`, "build"), `${O}/build`);
  assert.equal(R.keyOf(`${O}/decks/5?format=oldschool#card-list`, "page"), `${O}/decks/5?format=oldschool`);
});

test("storable: Next.js's default page header is kept; anything else private or no-store is not", () => {
  assert.equal(R.NEXT_DYNAMIC_CACHE_CONTROL, NEXT_DYNAMIC_CACHE_CONTROL);
  assert.equal(R.storable(html({ "cache-control": NEXT_DYNAMIC_CACHE_CONTROL }), "page"), true);
  assert.equal(R.storable(html({}), "shell"), true);
  assert.equal(R.storable(html({ "cache-control": "public, max-age=60" }), "page"), true);
  // Responses marked private/no-store explicitly:
  assert.equal(R.storable(html({ "cache-control": "private, no-store" }), "page"), false);
  assert.equal(R.storable(html({ "cache-control": "no-store" }), "shell"), false);
  assert.equal(R.storable(html({ "cache-control": "private" }), "build"), false);
  assert.equal(R.storable(html({ "cache-control": "max-age=0, Private" }), "page"), false);
  // The default page header is a page's, not a static file's.
  assert.equal(R.storable({ ...html({ "cache-control": NEXT_DYNAMIC_CACHE_CONTROL }), headers: { "cache-control": NEXT_DYNAMIC_CACHE_CONTROL } }, "static"), false);
  assert.equal(R.storable({ status: 200, type: "basic", headers: { "cache-control": "public, max-age=31536000, immutable", "content-type": "application/javascript" } }, "static"), true);
  assert.equal(R.storable(html({ "x-no-page-cache": "1" }), "page"), false);
  assert.equal(R.storable(html({ "x-no-page-cache": "0" }), "page"), true);
  assert.equal(R.storable(html({ vary: "*" }), "page"), false);
  assert.equal(R.storable(html({}, { status: 404 }), "page"), false);
  assert.equal(R.storable(html({}, { status: 0, type: "opaqueredirect" }), "page"), false);
  assert.equal(R.storable(html({}, { redirected: true }), "page"), false);
  assert.equal(R.storable(html({}, { type: "opaque" }), "static"), false);
  // Unhashed files are files too: any content type, Next.js's page header not accepted.
  assert.equal(R.storable({ status: 200, type: "basic", headers: { "content-type": "image/png" } }, "asset"), true);
  assert.equal(R.storable({ status: 200, type: "basic", headers: { "content-type": "image/png", "cache-control": NEXT_DYNAMIC_CACHE_CONTROL } }, "asset"), false);
  assert.equal(R.storable(null, "page"), false);
  // A Headers object works as well as a plain one.
  assert.equal(R.storable({ status: 200, type: "basic", headers: new Headers({ "Content-Type": "text/html", "Cache-Control": "private, no-store" }) }, "page"), false);
});

test("assetUrls: the page's own static files, once each", () => {
  const page = `<link rel="stylesheet" href="/_next/static/css/a.css" data-precedence="next"/><script src="/_next/static/chunks/b.js" async=""></script>
    <link rel="preload" href="/_next/static/media/f.woff2" as="font"/><script src="/_next/static/chunks/b.js"></script><img src="https://cards.scryfall.io/x.jpg"/><a href="/decks/1">`;
  assert.deepEqual(R.assetUrls(page), ["/_next/static/css/a.css", "/_next/static/chunks/b.js", "/_next/static/media/f.woff2"]);
  assert.deepEqual(R.assetUrls(""), []);
});

test("bounds and versions: the oldest go first; other versions' caches are deleted, other sites' kept", () => {
  assert.deepEqual(R.overflow(["a", "b", "c"], 2), ["a"]);
  assert.deepEqual(R.overflow(["a"], 2), []);
  assert.equal(R.MAX_PAGES, 30);
  assert.deepEqual(R.stale(["ofm-pages-v0", R.CACHES.pages, R.CACHES.static, R.CACHES.shell, "ofm-static-v0", "other-app"]), ["ofm-pages-v0", "ofm-static-v0"]);
  for (const name of Object.values(R.CACHES) as string[]) assert.ok(name.endsWith(`-${R.VERSION}`));
});

test("the shell's CSS and JS live in the shell cache, which trim never touches", () => {
  assert.equal(R.assetCache("shell"), R.CACHES.shell);
  assert.equal(R.assetCache("build"), R.CACHES.shell);
  assert.equal(R.assetCache("page"), R.CACHES.static);
  // The static cache's trim takes the oldest first, so a shell chunk there would go once 400 newer files came in:
  const shellChunk = "/_next/static/chunks/shell.js";
  const keys = [shellChunk, ...Array.from({ length: R.MAX_STATIC }, (_, i) => `/_next/static/chunks/${i}.js`)];
  assert.deepEqual(R.overflow(keys, R.MAX_STATIC), [shellChunk]);
  // …which is why it is never there: trim runs on the static cache only (public/sw.js cacheAssets, fromStatic).
  const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  assert.match(sw, /if \(name === R\.CACHES\.static\) await trim\(cache, R\.MAX_STATIC\)/);
  assert.doesNotMatch(sw, /trim\([^)]*CACHES\.shell/);
  // Re-precached on activate, so a new deploy's worker has its chunks.
  assert.match(sw, /addEventListener\("activate"[\s\S]*?await precache\(\)/);
});

test("unusedShellAssets: the shell cache drops the chunks no kept shell page loads any more", () => {
  const keys = [`${O}/table`, `${O}/offline`, `${O}/_next/static/chunks/old.js`, `${O}/_next/static/chunks/new.js`, `${O}${R.CHOICES_KEY}`];
  assert.deepEqual(R.unusedShellAssets(keys, ["/_next/static/chunks/new.js"]), [`${O}/_next/static/chunks/old.js`]);
  assert.deepEqual(R.unusedShellAssets(keys, ["/_next/static/chunks/new.js", "/_next/static/chunks/old.js"]), []);
});

test("a kept deck page is shown first only under the choices it was made under", () => {
  const cookies = { [FORMAT_COOKIE]: "premodern", [CURRENCY_COOKIE]: "eur" };
  const eur = R.expectedMode(`${O}/decks/5`, "", O, cookies);
  assert.equal(eur, "premodern.eur.");
  assert.equal(R.pageAnswer("premodern.eur.", eur), "cache");
  // USD chosen on another page since: the copy made in EUR is not shown first.
  const usd = R.expectedMode(`${O}/decks/5`, "", O, { ...cookies, [CURRENCY_COOKIE]: "usd" });
  assert.equal(R.pageAnswer("premodern.eur.", usd), "network");
  // Unknown choices (no cookieStore, no page has told the worker since it started) or a copy without its mode: network.
  assert.equal(R.expectedMode(`${O}/decks/5`, "", O, null), null);
  assert.equal(R.pageAnswer("premodern.eur.", null), "network");
  assert.equal(R.pageAnswer(null, eur), "network");
  // The URL and the linking page decide the format before the cookie; ?cur= / ?ce= before theirs.
  assert.equal(R.expectedMode(`${O}/decks/5?format=oldschool&cur=usd&ce=0`, "", O, cookies), "oldschool.usd.0");
  assert.equal(R.expectedMode(`${O}/decks/5`, `${O}/events/3?format=oldschool`, O, cookies), "oldschool.eur.");
  assert.equal(R.expectedMode(`${O}/decks/5`, "https://discord.com/x?format=oldschool", O, cookies), "premodern.eur.");
  assert.equal(R.expectedMode(`${O}/decks/5`, "", O, { [CE_COOKIE]: "1", [CURRENCY_COOKIE]: "gbp" }), "premodern..1");
});

test("the worker's expected mode is the x-ofm-mode proxy.ts sends (lib/request-mode.ts choices)", () => {
  const cases: { path: string; search: string; referer: string; cookies: Record<string, string> }[] = [
    { path: "/decks/5", search: "", referer: "", cookies: {} },
    { path: "/decks/5", search: "", referer: "", cookies: { fmt: "oldschool", currency: "usd", ce: "0" } },
    { path: "/decks/5", search: "?format=oldschool", referer: "", cookies: { currency: "eur" } },
    { path: "/decks/5", search: "?cur=usd&ce=1", referer: "", cookies: { currency: "eur", ce: "0" } },
    { path: "/decks/5", search: "", referer: `${O}/rogue?format=oldschool`, cookies: { fmt: "premodern" } },
    { path: "/decks/5", search: "?format=nope&cur=gbp", referer: "", cookies: { fmt: "x", currency: "?", ce: "2" } },
  ];
  for (const c of cases) {
    const server = requestMode(
      { host: "oldframemeta.com", pathname: c.path, search: c.search, cookie: (n) => c.cookies[n], acceptLanguage: "en-US", referer: c.referer || null },
      "oldframemeta.com",
      O,
    ).choices;
    assert.equal(R.expectedMode(`${O}${c.path}${c.search}`, c.referer, O, c.cookies), server, JSON.stringify(c));
  }
  assert.deepEqual(R.COOKIES, { format: FORMAT_COOKIE, currency: CURRENCY_COOKIE, ce: CE_COOKIE });
});

test("cookiesOf: the choice cookies out of document.cookie, nothing else", () => {
  assert.deepEqual(R.cookiesOf("theme=dark; fmt=oldschool; currency=usd; ce=1; ofm_session=secret"), { fmt: "oldschool", currency: "usd", ce: "1" });
  assert.deepEqual(R.cookiesOf(""), {});
  assert.deepEqual(R.cookiesOf("currency=%E0%A4%A"), {}); // malformed: as if unset
});

test("the pages that read the worker's caches use its own names (lib/sw-caches.ts)", () => {
  assert.deepEqual(SW_CACHES, R.CACHES);
  const offline = readFileSync(new URL("../../components/table/OfflineDecks.tsx", import.meta.url), "utf8");
  assert.match(offline, /SW_CACHES\.pages/);
  assert.doesNotMatch(offline, /["'`]ofm-(pages|shell|static)-/);
  // The shell's background refresh never leaves an unhandled rejection when answered from the cache.
  const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  const shell = /async function shell\([\s\S]*?\n\}/.exec(sw)?.[0] ?? "";
  assert.match(shell, /fresh\.catch\(\(\) => null\)/);
});
