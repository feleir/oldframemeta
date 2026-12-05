// The page cache's rules (lib/page-cache-rules.ts): the key, what is kept, the
// filtered-render throttle and redirect targets.
import assert from "node:assert/strict";
import type { IncomingHttpHeaders } from "node:http";
import { test } from "node:test";
import {
  NEXT_DYNAMIC_CACHE_CONTROL,
  allowLongTailMiss,
  cacheControlAllows,
  filteredThrottle,
  gateFiltered,
  isLongTailPath,
  isPinnedKey,
  keepable,
  keyOf,
  siteImageKeys,
  safeLocation,
  pageBytes,
  replayHeaders,
  REPLAY_USER_AGENT,
  REVALIDATE_HEADER,
  sameSecret,
  staleCacheControl,
} from "../page-cache-rules";
import { shareCheck } from "../share-links";

const HOST = "oldframemeta.example";
const SITE = `https://${HOST}`;
const get = (url: string, headers: IncomingHttpHeaders = {}) => ({ method: "GET", url, headers: { host: HOST, "user-agent": "Mozilla/5.0", ...headers } });
const key = (url: string, headers: IncomingHttpHeaders = {}) => keyOf(get(url, headers), HOST, SITE);

test("keyOf: pages only, GET only, one key per URL, format, currency and kind", () => {
  assert.equal(keyOf({ method: "POST", url: "/", headers: { host: HOST } }, HOST, SITE), null);
  assert.equal(key("/api/health"), null);
  assert.equal(key("/_next/static/x.js"), null);
  assert.equal(key("/file.png"), null);
  assert.ok(key("/sitemap.xml"));
  assert.equal(key("//evil.com"), null);
  assert.equal(key("/\\evil.com?month=1"), null); // a backslash is never a page of ours
  assert.equal(key("/", { "x-middleware-subrequest": "1" }), null);
  const a = key("/archetypes/burn")!;
  assert.equal(key("/archetypes/burn")!.key, a.key);
  assert.notEqual(key("/archetypes/burn?format=oldschool")!.key, a.key);
  assert.notEqual(key("/archetypes/burn", { cookie: "currency=usd" })!.key, a.key);
  assert.notEqual(key("/archetypes/burn", { rsc: "1", "next-router-state-tree": "x" })!.key, a.key);
  assert.notEqual(key("/archetypes/burn", { "user-agent": "" })!.key, a.key);
  assert.deepEqual(key("/?cur=usd")!.cookies, [["currency", "usd"]]);
});

test("Cache-Control: Next.js's dynamic-page default is kept, any other private/no-store is not", () => {
  assert.equal(cacheControlAllows(undefined), true);
  assert.equal(cacheControlAllows("public, max-age=60"), true);
  assert.equal(cacheControlAllows(NEXT_DYNAMIC_CACHE_CONTROL), true);
  assert.equal(cacheControlAllows("private, no-cache, no-store, max-age=0, must-revalidate".toUpperCase()), true);
  assert.equal(cacheControlAllows("private"), false);
  assert.equal(cacheControlAllows("no-store"), false);
  assert.equal(cacheControlAllows("private, max-age=60"), false);
  assert.equal(cacheControlAllows('private="set-cookie", max-age=60'), false);
  assert.equal(cacheControlAllows("no-cache, no-store"), false);
  assert.equal(cacheControlAllows("max-age=0, no-cache"), true);
});

test("keepable: clean 200s with their headers; refuses errors, personal answers and foreign cookies", () => {
  const base = { "content-type": "text/html", "cache-control": NEXT_DYNAMIC_CACHE_CONTROL, "content-length": 10, date: "x", vary: "rsc" };
  assert.deepEqual(keepable(200, base), [
    ["content-type", "text/html"],
    ["cache-control", NEXT_DYNAMIC_CACHE_CONTROL],
    ["vary", "rsc"],
  ]);
  assert.equal(keepable(404, base), null);
  assert.equal(keepable(200, { ...base, "cache-control": "private, max-age=0" }), null);
  assert.equal(keepable(200, { ...base, "cache-control": "no-store" }), null);
  assert.equal(keepable(200, { ...base, "x-no-page-cache": "1" }), null);
  assert.ok(keepable(200, { ...base, "x-no-page-cache": "0" }));
  assert.ok(keepable(200, { ...base, "set-cookie": ["currency=usd; Path=/", "ce=1; Path=/"] }));
  assert.equal(keepable(200, { ...base, "set-cookie": "sid=x; Path=/" }), null);
  assert.equal(keepable(200, { ...base, "set-cookie": ["currency=usd", "other=1"] }), null);
});

test("safeLocation: paths on the site only; backslashes and other origins refused", () => {
  assert.equal(safeLocation("/archetypes/burn?from=2026-08#filters-removed=x", SITE), "/archetypes/burn?from=2026-08#filters-removed=x");
  assert.equal(safeLocation("/\\evil.com#filters-removed", SITE), null);
  assert.equal(safeLocation("/\\evil.com", SITE), null);
  assert.equal(safeLocation("//evil.com", SITE), null);
  assert.equal(safeLocation("https://evil.com/", SITE), null);
  assert.equal(safeLocation("/a\tb", SITE), null);
  assert.equal(safeLocation("/%5Cevil.com", SITE), "/%5Cevil.com"); // encoded: a path, not a host
});

const bounds = { first: "2025-11", last: "2026-11", card: () => null, archetype: (s: string) => s === "burn", country: () => null };
const gate = (url: string, headers: IncomingHttpHeaders, ip: string, throttle = filteredThrottle(() => 0), busy = false) =>
  gateFiltered({ headers }, url, ip, { busy, throttle, base: SITE, share: (u) => shareCheck(u, "premodern", false, bounds) });

test("filtered renders: only RSC navigations get the site budget; full-page same-origin loads use the shared gate", () => {
  const t = filteredThrottle(() => 0);
  const url = "/archetypes/burn?month=2026-09&card=x&board=main";
  // From outside, or a full-page load spoofing Sec-Fetch-Site: same-origin: non-shareable params are dropped by a redirect.
  assert.equal(gate(url, {}, "1.1.1.1", t)?.status, 302);
  const sfs = gate(url, { "sec-fetch-site": "same-origin" }, "2.2.2.2", t);
  assert.equal(sfs?.status, 302);
  assert.match((sfs as { location: string }).location, /^\/archetypes\/burn#filters-removed=/);
  // A canonical shareable full-page load with Sec-Fetch-Site: same-origin still uses the small shared overall budget (15 burst),
  // and redirects to the cached unfiltered page while busy instead of leaking into SQLite.
  const shareUrl = "/archetypes/burn?from=2026-08";
  const tShare = filteredThrottle(() => 0);
  let rendered = 0;
  for (let i = 0; i < 40; i++) {
    if (gate(shareUrl, { "sec-fetch-site": "same-origin" }, `10.1.0.${i}`, tShare) === null) rendered++;
  }
  assert.equal(rendered, 15);
  assert.equal(gate(shareUrl, { "sec-fetch-site": "same-origin" }, "10.1.0.99", filteredThrottle(() => 0), true)?.status, 302);
  // An RSC navigation inside the site keeps full filters within its per-client budget (30), then 429.
  const t2 = filteredThrottle(() => 0);
  for (let i = 0; i < 30; i++) assert.equal(gate(url, { rsc: "1" }, "3.3.3.3", t2), null);
  assert.deepEqual(gate(url, { rsc: "1" }, "3.3.3.3", t2), { status: 429, retryAfter: 30 });
  // Unfiltered URLs are never gated.
  assert.equal(gate("/archetypes/burn?format=oldschool", {}, "4.4.4.4", t2), null);
});

test("filtered renders: the overall RSC site budget bounds a crawler spoofing rsc: 1 across many addresses", () => {
  const t = filteredThrottle(() => 0);
  let rendered = 0;
  for (let i = 0; i < 100; i++) if (gate("/?month=2026-01&x=1", { rsc: "1" }, `10.0.${i >> 8}.${i & 255}`, t) === null) rendered++;
  assert.equal(rendered, 60);
});

test("filtered renders: crawlers on filtered pages redirect straight to the unfiltered URL without spending shared budget", () => {
  const t = filteredThrottle(() => 0);
  const url = "/archetypes/burn?from=2026-08";
  const crawler = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" };
  assert.deepEqual(gate(url, crawler, "9.1.1.1", t), { status: 302, location: "/archetypes/burn" });
  // Shared budget was untouched for a real visitor right after.
  assert.equal(gate(url, {}, "9.1.1.2", t), null);
});

test("filtered renders: a shared link keeps its bounded filters within the small budget", () => {
  const t = filteredThrottle(() => 0);
  const url = "/archetypes/burn?from=2026-08";
  let rendered = 0;
  for (let i = 0; i < 20; i++) if (gate(url, {}, "5.5.5.5", t) === null) rendered++;
  assert.equal(rendered, 6);
  assert.equal(gate(url, {}, "6.6.6.6", t, true)?.status, 302); // database busy: without filters
});

test("filtered renders: the redirect for /\\evil.com is refused, not sent", () => {
  // keyOf keeps such a request out of the cache already; the gate checks its own targets too.
  const r = gate("/\\evil.com?month=1", {}, "7.7.7.7");
  assert.deepEqual(r, { status: 400 });
});

test("filtered renders: an untrusted address (a shared Cloudflare edge) is not budgeted per address", () => {
  const t = filteredThrottle(() => 0);
  const url = "/archetypes/burn?month=2026-09&card=x&board=main";
  const g = () =>
    gateFiltered({ headers: { rsc: "1" } }, url, "5.5.5.5", {
      busy: false,
      throttle: t,
      base: SITE,
      trusted: false,
      share: (u) => shareCheck(u, "premodern", false, bounds),
    });
  let rendered = 0;
  for (let i = 0; i < 100; i++) if (g() === null) rendered++;
  // Many visitors behind one edge share the overall RSC budget only (60 at once), not 30 per address.
  assert.equal(rendered, 60);
});

test("share images of filtered links: canonical ones render within their own budget, never redirected for normal use", () => {
  const t = filteredThrottle(() => 0);
  const bot = { "user-agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" };
  const page = "/archetypes?from=2025-12&platform=mtgo";
  const image = "/opengraph-image?from=2025-12&platform=mtgo";
  // The bot unfurls six shared links: page then image each time, from one address.
  for (let i = 0; i < 6; i++) {
    assert.equal(gate(page, bot, "8.8.8.8", t), null);
    assert.equal(gate(image, bot, "8.8.8.8", t), null);
  }
  // The pages' budget is spent; the images' is not.
  assert.equal(gate(page, bot, "8.8.8.8", t)?.status, 302);
  for (let i = 0; i < 6; i++) assert.equal(gate(image, bot, "8.8.8.8", t), null);
  // Past it: the site's image, without filters and without a removed-filters marker (never a 429).
  assert.deepEqual(gate(image, bot, "8.8.8.8", t), { status: 302, location: "/opengraph-image" });
  assert.deepEqual(gate(`${image}&format=oldschool`, bot, "8.8.8.8", t), { status: 302, location: "/opengraph-image?format=oldschool" });
  // While the database is busy, the same.
  assert.deepEqual(gate(image, bot, "9.9.9.9", filteredThrottle(() => 0), true), { status: 302, location: "/opengraph-image" });
});

test("share images: a non-canonical or bad query is rewritten once, with no marker", () => {
  const t = filteredThrottle(() => 0);
  assert.deepEqual(gate("/opengraph-image?platform=mtgo&from=2025-12", {}, "1.2.3.4", t), { status: 302, location: "/opengraph-image?from=2025-12&platform=mtgo" });
  assert.deepEqual(gate("/opengraph-image?platform=arena&month=2026-01", {}, "1.2.3.4", t), { status: 302, location: "/opengraph-image" });
  assert.deepEqual(gate("/twitter-image?top8=1&x=1", {}, "1.2.3.4", t), { status: 302, location: "/twitter-image?top8=1" });
  // A page's own image carries the format and prices only: not filtered, never gated.
  assert.equal(gate("/cards/lightning-bolt/opengraph-image?format=oldschool&cur=usd", {}, "1.2.3.4", t), null);
  assert.equal(gate("/decks/123/opengraph-image?cur=usd", {}, "1.2.3.4", t), null);
  // Anything else on a page's image is dropped (it reads none of it).
  assert.deepEqual(gate("/events/12/opengraph-image?from=2026-01", {}, "1.2.3.4", t), { status: 302, location: "/events/12/opengraph-image" });
});

test("replayHeaders: a background re-render asks for the same page under the same key, without any other cookie", () => {
  const cases: [string, IncomingHttpHeaders][] = [
    ["/", {}],
    ["/archetypes/burn?from=2026-01", { "accept-language": "en-US,en;q=0.9", cookie: "fmt=oldschool; currency=usd; _ga=GA1.2; ce=1" }],
    ["/archetypes", { rsc: "1", "next-router-state-tree": "%5B%22%22%5D", "next-url": "/archetypes", referer: `${SITE}/` }],
    ["/cards", { "user-agent": "" }],
    ["/archetypes", { referer: `${SITE}/archetypes?format=oldschool&from=2026-01&card=${"x".repeat(3000)}` }],
    ["/archetypes", { referer: "https://elsewhere.example/?format=oldschool" }],
  ];
  for (const [url, headers] of cases) {
    const original = get(url, headers);
    const replay = replayHeaders(original.headers, HOST)!;
    assert.ok(keyOf(original, HOST, SITE), url);
    assert.equal(keyOf({ method: "GET", url, headers: replay }, HOST, SITE)?.key, keyOf(original, HOST, SITE)?.key, url);
    assert.equal(replay["accept-encoding"], "gzip");
  }
  const r = replayHeaders(get("/", { cookie: "fmt=oldschool; sid=tok.sig; _ga=1", "x-forwarded-for": "1.2.3.4", "sec-fetch-site": "none" }).headers, HOST)!;
  assert.equal(r.cookie, "fmt=oldschool", "only proxy.ts's own cookies, never any other cookie");
  assert.equal(r["x-forwarded-for"], undefined);
  assert.equal(REVALIDATE_HEADER in r, false);
});

test("replayHeaders: no visitor-controlled text kept beyond small limits", () => {
  const r = replayHeaders(get("/", { "user-agent": "Mozilla/5.0 " + "x".repeat(2000), referer: `${SITE}/?format=oldschool&q=${"y".repeat(5000)}`, accept: "text/html" }).headers, HOST)!;
  assert.equal(r["user-agent"], REPLAY_USER_AGENT, "a non-empty user agent becomes a fixed one (only its presence is keyed)");
  assert.equal(r.referer, `http://${HOST}/?format=oldschool`, "only the format a same-site Referer names");
  assert.equal(r.accept, undefined);
  assert.equal(replayHeaders(get("/").headers, HOST)?.referer, undefined);
  assert.equal(replayHeaders(get("/", { "next-router-state-tree": "z".repeat(5000), rsc: "1" }).headers, HOST), null, "too long: not kept");
  assert.equal(replayHeaders(get("/", { "accept-language": "en,".repeat(200) }).headers, HOST), null);
  assert.equal(replayHeaders(get("/", { cookie: `currency=${"u".repeat(100)}` }).headers, HOST), null);
  const total = Object.entries(replayHeaders(get("/", { rsc: "1", "next-router-state-tree": "s".repeat(4096), "next-url": "/".repeat(512) }).headers, HOST)!).reduce((n, [k, v]) => n + k.length + v.length, 0);
  assert.ok(total < 6000, `bounded (${total})`);
});

test("pageBytes counts the body, the URL, the kept headers and the replayed ones", () => {
  const base = pageBytes(1000, "/", [], {});
  assert.equal(pageBytes(1000, "/abc", [], {}) - base, 3);
  assert.equal(pageBytes(1000, "/", [["content-type", "text/html"]], {}) - base, 12 + 9 + 16);
  assert.equal(pageBytes(1000, "/", [["link", ["a", "bc"]]], {}) - base, 4 + 3 + 16);
  assert.equal(pageBytes(1000, "/", [], { "next-router-state-tree": "x".repeat(4000) }) - base, 22 + 4000 + 16);
  assert.ok(base >= 1000);
});

test("staleCacheControl: a stale answer is never kept by a shared cache for long", () => {
  assert.equal(staleCacheControl(NEXT_DYNAMIC_CACHE_CONTROL), NEXT_DYNAMIC_CACHE_CONTROL, "already not for shared caches");
  assert.equal(staleCacheControl("private, max-age=300"), "private, max-age=300");
  assert.equal(staleCacheControl("no-store"), "no-store");
  assert.equal(staleCacheControl("public, max-age=86400, immutable"), "public, max-age=60, s-maxage=60");
  assert.equal(staleCacheControl("public, s-maxage=86400"), "public, max-age=60, s-maxage=60");
  assert.equal(staleCacheControl(undefined), "public, max-age=60, s-maxage=60");
  assert.equal(staleCacheControl(["public", "max-age=3600"]), "public, max-age=60, s-maxage=60");
});

test("sameSecret: exact match only", () => {
  assert.equal(sameSecret("abc123", "abc123"), true);
  assert.equal(sameSecret("abc124", "abc123"), false);
  assert.equal(sameSecret("abc12", "abc123"), false);
  assert.equal(sameSecret("", "abc123"), false);
  assert.equal(sameSecret(null, "abc123"), false);
});

test("reserveFull keeps the last connections for unfiltered pages", async () => {
  const { reserveFull } = await import("../page-cache-rules");
  assert.equal(reserveFull({ running: 0, waiting: 0, max: 5 }), false);
  assert.equal(reserveFull({ running: 2, waiting: 0, max: 5 }), false);
  assert.equal(reserveFull({ running: 3, waiting: 0, max: 5 }), true);
  assert.equal(reserveFull({ running: 0, waiting: 1, max: 5 }), true);
  assert.equal(reserveFull({ running: 0, waiting: 0, max: 1 }), false); // never refuses everything
});

test("siteImageKey: a share image's busy answer is the site-wide image in the same format, currency and agent class", () => {
  const ua = { "user-agent": "Discordbot/2.0", "accept-language": "en-US" };
  const card = key("/cards/stifle/opengraph-image?format=oldschool", ua)!;
  const site = key("/opengraph-image?format=oldschool", ua)!;
  // The query string is part of a page's key: the kept site image is the one the site's links name (?format=oldschool), else the bare one.
  assert.deepEqual(siteImageKeys(card.key), [site.key, key("/opengraph-image", { ...ua, cookie: "fmt=oldschool" })!.key]);
  const pm = key("/archetypes/burn/opengraph-image?from=2026-09", ua)!;
  assert.deepEqual(siteImageKeys(pm.key), [key("/opengraph-image", ua)!.key]);
});

test("isPinnedKey: hot sections and unfiltered archetypes are pinned; long-tail and filtered views are not", () => {
  assert.equal(isPinnedKey(key("/")!.key), true);
  assert.equal(isPinnedKey(key("/archetypes?format=oldschool")!.key), true);
  assert.equal(isPinnedKey(key("/archetypes/burn")!.key), true);
  assert.equal(isPinnedKey(key("/opengraph-image")!.key), true);
  assert.equal(isPinnedKey(key("/archetypes/burn?from=2026-08")!.key), false);
  assert.equal(isPinnedKey(key("/cards/lightning-bolt")!.key), false);
  assert.equal(isPinnedKey(key("/decks/12345")!.key), false);
  assert.equal(isPinnedKey(key("/events/42")!.key), false);
  assert.equal(isPinnedKey(key("/build")!.key), false);
});

test("cookie-less rsc: 1 and elevated/shed pressure are bounded by gateFiltered", () => {
  const url = "/archetypes/burn?month=2026-09&card=x&board=main";
  // A scraper spoofing rsc: 1 without a verified browser cookie shares the tight shared.overall budget (15 burst), not 60.
  const t = filteredThrottle(() => 0);
  let rendered = 0;
  for (let i = 0; i < 40; i++) {
    const r = gateFiltered({ headers: { rsc: "1" } }, url, `10.2.0.${i}`, {
      busy: false,
      throttle: t,
      base: SITE,
      browser: false,
      pressure: "normal",
      share: (u) => shareCheck(u, "premodern", false, bounds),
    });
    if (r === null) rendered++;
  }
  assert.equal(rendered, 15);
  // Under elevated pressure, cookie-less rsc: 1 gets 429 immediately while a verified browser still passes.
  const t2 = filteredThrottle(() => 0);
  assert.deepEqual(
    gateFiltered({ headers: { rsc: "1" } }, url, "10.2.1.1", {
      busy: false,
      throttle: t2,
      base: SITE,
      browser: false,
      pressure: "elevated",
      share: (u) => shareCheck(u, "premodern", false, bounds),
    }),
    { status: 429, retryAfter: 30 },
  );
  assert.equal(
    gateFiltered({ headers: { rsc: "1" } }, url, "10.2.1.2", {
      busy: false,
      throttle: t2,
      base: SITE,
      browser: true,
      pressure: "elevated",
      share: (u) => shareCheck(u, "premodern", false, bounds),
    }),
    null,
  );
  // Under elevated pressure, a full-page shareable filtered link redirects 302 to the cached unfiltered page.
  assert.equal(
    gateFiltered({ headers: {} }, "/archetypes/burn?from=2026-08", "10.2.1.3", {
      busy: false,
      throttle: t2,
      base: SITE,
      browser: false,
      pressure: "elevated",
      share: (u) => shareCheck(u, "premodern", false, bounds),
    })?.status,
    302,
  );
});

test("allowLongTailMiss: verified browsers pass; cookie-less long-tail misses are capped and shed under pressure", () => {
  assert.equal(isLongTailPath("/cards/lightning-bolt"), true);
  assert.equal(isLongTailPath("/decks/52351?cur=eur"), true);
  assert.equal(isLongTailPath("/events/99"), true);
  assert.equal(isLongTailPath("/cards/lightning-bolt/opengraph-image"), false);
  assert.equal(isLongTailPath("/archetypes/burn"), false);
  assert.equal(isLongTailPath("/cards"), false);

  const t = filteredThrottle(() => 0);
  let allowed = 0;
  for (let i = 0; i < 50; i++) {
    if (allowLongTailMiss("/cards/lightning-bolt", { browser: false, pressure: "normal", busy: false, throttle: t })) allowed++;
  }
  assert.equal(allowed, 30);
  // Verified browser always passes even after cookie-less bucket is empty or pressure is elevated.
  assert.equal(allowLongTailMiss("/cards/lightning-bolt", { browser: true, pressure: "shed", busy: true, throttle: t }), true);
  // Cookie-less long-tail miss is refused immediately under elevated/shed pressure or busy DB.
  const fresh = filteredThrottle(() => 0);
  assert.equal(allowLongTailMiss("/decks/52351", { browser: false, pressure: "elevated", busy: false, throttle: fresh }), false);
  assert.equal(allowLongTailMiss("/decks/52351", { browser: false, pressure: "normal", busy: true, throttle: fresh }), false);
});
