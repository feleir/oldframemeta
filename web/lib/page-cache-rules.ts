// The page cache's decisions (lib/page-cache.ts), as pure functions: which requests it may answer or
// keep (the key), which responses it may keep, how filtered renders are throttled, and how a redirect
// target is checked. Unit-tested in lib/__tests__/page-cache-rules.test.ts.
//
// Cache safety: the cache is shared by every visitor, so private responses must never go in.
// - A response is kept only when its Cache-Control is absent, public, or exactly Next.js's default
//   for a dynamic page (NEXT_DYNAMIC_CACHE_CONTROL). Next.js 16 sends that header on every page this
//   site renders (they all read the request headers, so all are dynamic; checked on `/` 18 Nov 2026),
//   so "never keep `private`/`no-store`" alone would keep nothing. Any other Cache-Control naming
//   `private` or `no-store` (a route that sets its own) is not kept, and a page can always opt out
//   with the response header `x-no-page-cache: 1` (NO_PAGE_CACHE_HEADER). A response that sets any
//   cookie but proxy.ts's own is not kept either.
import { timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { GameFormat } from "./formats";
import type { Pressure } from "./load-shed";
import { BOT } from "./pageviews";
import { TokenBuckets } from "./rate-limit";
import { CE_COOKIE, CURRENCY_COOKIE, FORMAT_COOKIE, filteredQuery, refererFormat, requestMode, unfilteredUrl } from "./request-mode";
import { isShareImagePath, removedMarker, type ShareCheck } from "./share-links";

/** What Next.js 16 sends on a dynamically rendered page: the one `private`/`no-store` value the cache may still keep. */
export const NEXT_DYNAMIC_CACHE_CONTROL = "private, no-cache, no-store, max-age=0, must-revalidate";
/** A response header that keeps a response out of the page cache (any value but "0"). */
export const NO_PAGE_CACHE_HEADER = "x-no-page-cache";

// Paths that are never pages: Next.js assets and the API; files (with a dot) except the two generated ones.
const NOT_PAGE = /^\/(_next|api)\//;
const FILE = /\.[a-z0-9]+$/i;
const GENERATED_FILES = new Set(["/sitemap.xml", "/robots.txt"]);
// Request headers that change what Next.js renders without being part of the key (a CSP header's
// nonce goes into the HTML; the others are Next.js internals): such requests are not cached.
const UNKEYED = /^(content-security-policy|next-hmr-refresh|next-test|x-middleware-|x-invoke-|x-nextjs-|x-now-)/;
// Response headers that belong to one response, not to the page.
const SKIP = new Set(["connection", "keep-alive", "transfer-encoding", "content-length", "content-encoding", "date", "set-cookie", "x-page-cache", NO_PAGE_CACHE_HEADER]);
const OWN_COOKIES = new Set([FORMAT_COOKIE, CURRENCY_COOKIE, CE_COOKIE]);

export interface RequestLike {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
}

export const header = (req: { headers: IncomingHttpHeaders }, name: string): string | null => {
  const v = req.headers[name];
  return Array.isArray(v) ? v.join(", ") : (v ?? null);
};

/** A reader for one cookie of a Cookie header (decoded; undefined when absent). */
export function cookieReader(raw: string | null): (name: string) => string | undefined {
  return (name) => {
    for (const part of (raw ?? "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i).trim() === name) {
        const v = part.slice(i + 1).trim();
        try {
          return decodeURIComponent(v);
        } catch {
          return v;
        }
      }
    }
    return undefined;
  };
}

/**
 * A request path or URL as Next.js routes it: the pathname of `new URL(…)` (dot segments resolved), percent-decoded.
 * Null when it does not decode: such a request is never cached. keyOf and lib/page-disk.ts persistable both read
 * paths through it.
 */
export function normalPath(pathOrUrl: string): string | null {
  try {
    return decodeURIComponent(new URL(pathOrUrl, "http://localhost").pathname);
  } catch {
    return null;
  }
}

export interface CacheKey {
  key: string;
  cookies: [string, string][]; // the cookies proxy.ts would set, added to every answer
  choices: string; // proxy.ts `x-ofm-mode` for this request (the stored one is another visitor's: lib/request-mode.ts choices)
  format: GameFormat;
  ce: boolean;
}

/**
 * The cache key, or null when the request is not for the cache (not a GET for a page, a header that
 * changes the rendering, a canonical-host redirect).
 */
export function keyOf(req: RequestLike, siteHost: string, siteUrl: string): CacheKey | null {
  const raw = req.url;
  if (req.method !== "GET" || !raw?.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  for (const name of Object.keys(req.headers)) if (UNKEYED.test(name)) return null;
  const cookie = header(req, "cookie");
  const url = new URL(raw, "http://localhost");
  const path = url.pathname;
  // The rules read the path as Next.js routes it, percent-decoded; the key keeps it as sent.
  const routed = normalPath(path);
  if (routed === null || NOT_PAGE.test(routed) || (FILE.test(routed) && !GENERATED_FILES.has(routed))) return null;
  const mode = requestMode(
    { host: header(req, "host"), pathname: path, search: url.search, cookie: cookieReader(cookie), acceptLanguage: header(req, "accept-language"), referer: header(req, "referer") },
    siteHost,
    siteUrl,
  );
  if (mode.redirect) return null;
  const rsc =
    header(req, "rsc") === "1"
      ? ["rsc", header(req, "next-router-state-tree"), header(req, "next-router-prefetch"), header(req, "next-router-segment-prefetch"), header(req, "next-url")].join("\u0001")
      : "";
  // Metadata goes in <head> for every user agent (next.config.ts htmlLimitedBots) except an empty one.
  const ua = header(req, "user-agent") ? "" : "no-ua";
  return { key: [mode.format, mode.currency, mode.ce ? "ce" : "", ua, path + url.search, rsc].join("\u0000"), cookies: mode.setCookies, choices: mode.choices, format: mode.format, ce: mode.ce };
}

/**
 * The cache keys of the site-wide share image (app/opengraph-image.tsx, unfiltered) in a key's format, currency and
 * user-agent class: what lib/page-cache.ts answers a share image request with while the database is busy, instead of
 * a 503 a link preview (Discord, X) would keep for the link.
 */
export function siteImageKeys(key: string): string[] {
  const parts = key.split("\u0000");
  const at = (path: string) => [...parts.slice(0, 4), path, ""].join("\u0000");
  // The site's own links name the format (lib/routes.ts inFormat): Old School's image is kept under ?format=oldschool.
  return parts[0] === "premodern" ? [at("/opengraph-image")] : [at(`/opengraph-image?format=${parts[0]}`), at("/opengraph-image")];
}

/** Whether a Cache-Control value lets the shared cache keep the response (see the top of this file). */
export function cacheControlAllows(value: string | null | undefined): boolean {
  if (!value) return true;
  const v = value.trim().toLowerCase();
  if (v === NEXT_DYNAMIC_CACHE_CONTROL) return true;
  return !/(^|[\s,])(private|no-store)([\s,=]|$)/.test(v);
}

/**
 * The headers to keep with a response, or null when it must not be kept: a status other than 200,
 * a Cache-Control that forbids it, the opt-out header, or a cookie other than proxy.ts's own.
 */
export function keepable(status: number, headers: Record<string, number | string | string[] | undefined>): [string, string | string[]][] | null {
  if (status !== 200) return null;
  const cc = headers["cache-control"];
  if (!cacheControlAllows(Array.isArray(cc) ? cc.join(", ") : cc === undefined ? null : String(cc))) return null;
  const opt = headers[NO_PAGE_CACHE_HEADER];
  if (opt !== undefined && String(opt).trim() !== "0") return null;
  const kept: [string, string | string[]][] = [];
  for (const [k, v] of Object.entries(headers)) {
    if (k === "set-cookie") {
      const names = (Array.isArray(v) ? v : [String(v)]).map((c) => c.split("=")[0].trim());
      if (names.some((n) => !OWN_COOKIES.has(n))) return null;
    } else if (!SKIP.has(k) && v !== undefined) {
      kept.push([k, typeof v === "number" ? String(v) : v]);
    }
  }
  return kept;
}

/**
 * The request header that marks the site asking itself to render a page anew (lib/page-cache.ts: a background
 * re-render of a stale page, or the warm-up, lib/warm.ts). Its value is a random secret made at start, and only a
 * request from the machine itself counts, so nobody else can buy uncached renders with it.
 */
export const REVALIDATE_HEADER = "x-page-cache-revalidate";

// The request headers keyOf reads as they are, each with the longest value kept (a longer one: the page is not kept,
// so a visitor cannot make the cache hold kilobytes of their own headers). The user agent and the Referer are not
// copied: keyOf reads only whether there is a user agent (Next.js renders every non-empty one the same:
// next.config.ts htmlLimitedBots) and which format a same-site Referer names (lib/request-mode.ts refererFormat).
const REPLAYED: [string, number][] = [
  ["host", 255],
  ["accept-language", 256],
  ["rsc", 8],
  ["next-router-state-tree", 4096],
  ["next-router-prefetch", 8],
  ["next-router-segment-prefetch", 512],
  ["next-url", 512],
];
const MAX_COOKIE = 64; // each of proxy.ts's own cookies (short codes: a format, a currency, 1)
/** The user agent a replayed request sends in place of a visitor's non-empty one. */
export const REPLAY_USER_AGENT = "oldframemeta-revalidate";

/**
 * The headers to send again when a kept page is re-rendered in the background (lib/page-cache.ts): those its key
 * depends on (REPLAYED), the user agent's presence, the Referer's format reduced to `http://<host>/?format=…`, and of
 * the cookies only proxy.ts's own (the format, currency and CE choices), never a session or any other cookie. Always
 * asking for gzip, as the cache keeps pages compressed. Null when a value is over its limit: such a page is not kept.
 */
export function replayHeaders(headers: IncomingHttpHeaders, siteHost: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [n, max] of REPLAYED) {
    const v = header({ headers }, n);
    if (v === null) continue;
    if (v.length > max) return null;
    out[n] = v;
  }
  const ua = header({ headers }, "user-agent");
  if (ua !== null) out["user-agent"] = ua ? REPLAY_USER_AGENT : "";
  const fmt = refererFormat(header({ headers }, "referer"), header({ headers }, "host"), siteHost);
  if (fmt) out.referer = `http://${out.host ?? siteHost}/?format=${fmt}`;
  const read = cookieReader(header({ headers }, "cookie"));
  const own: string[] = [];
  for (const n of OWN_COOKIES) {
    const v = read(n);
    if (v === undefined) continue;
    if (v.length > MAX_COOKIE) return null;
    own.push(`${n}=${encodeURIComponent(v)}`);
  }
  if (own.length) out.cookie = own.join("; ");
  out["accept-encoding"] = "gzip";
  return out;
}

/** About how much memory a kept page takes: its body, its URL, its response headers and its replayed headers. */
export function pageBytes(body: number, url: string, headers: [string, string | string[]][], replay: Record<string, string>): number {
  let n = 256 + body + url.length; // the entry itself, its key (about the URL) and fields
  for (const [k, v] of headers) n += k.length + (Array.isArray(v) ? v.join("").length : v.length) + 16;
  for (const [k, v] of Object.entries(replay)) n += k.length + v.length + 16;
  return n;
}

/**
 * The Cache-Control of a stale answer (lib/page-cache.ts): the kept one when it already forbids shared caches
 * (`private`, `no-store`: Next.js's default on every page); otherwise a minute at most, so no CDN or browser keeps
 * an old copy (a share image is kept a day when fresh) after its fresh copy is out.
 */
export function staleCacheControl(kept: string | string[] | undefined): string {
  const v = Array.isArray(kept) ? kept.join(", ") : kept;
  if (v && /(^|[\s,])(private|no-store)([\s,=]|$)/i.test(v)) return v;
  return "public, max-age=60, s-maxage=60";
}

/** Whether a revalidate header's value is the secret, in constant time. */
export function sameSecret(given: string | null, secret: string): boolean {
  if (given === null) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * A redirect target on this site as a path, or null when it is not one: built with `new URL(target, base)`
 * and kept only when the origin is unchanged; a backslash anywhere is refused (browsers read `/\evil.com`
 * as `//evil.com`), as are control characters.
 */
export function safeLocation(target: string, base: string): string | null {
  if (!target.startsWith("/") || target.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(target)) return null;
  let u: URL;
  try {
    u = new URL(target, base);
  } catch {
    return null;
  }
  if (u.origin !== new URL(base).origin) return null;
  return `${u.pathname}${u.search}${u.hash}`;
}

// Link-preview unfurlers that fetch a shared filtered page for its OG tags and then its share image;
// other bots matching BOT (search and AI crawlers) are disallowed from filtered URLs by robots.txt.
const PREVIEW_BOT = /discord|slack|twitter|facebookexternalhit|embedly|whatsapp|telegram|preview|linkedin|bluesky|mastodon|signal|skype|pinterest/i;

/** Whether the request's User-Agent names a crawler (not a link-preview unfurler). */
export function isFilteredCrawler(req: { headers: IncomingHttpHeaders }): boolean {
  const ua = header(req, "user-agent");
  return !!ua && BOT.test(ua) && !PREVIEW_BOT.test(ua);
}

/**
 * In-site client navigations (Next.js RSC requests). Full-page loads carrying `Sec-Fetch-Site: same-origin`
 * are no longer trusted here (5 Dec 2026: a residential-proxy botnet across ~14k IPs spoofed
 * `Sec-Fetch-Site: same-origin` and `Referer` on full-page filtered URLs, draining shared-CPU burst
 * balance and starving SQLite); they go through the bounded shared-link gate instead.
 */
export function fromSite(req: { headers: IncomingHttpHeaders }): boolean {
  return header(req, "rsc") === "1";
}

// Hot top-level routes kept pinned ahead of long-tail /cards/*, /decks/*, /events/* and filtered views.
const PINNED_PATHS = new Set([
  "/",
  "/archetypes",
  "/cards",
  "/events",
  "/rogue",
  "/trends",
  "/budget",
  "/xpoints",
  "/matchups",
  "/regions",
  "/bans",
  "/guide",
  "/about",
  "/methodology",
  "/privacy",
  "/opengraph-image",
  "/twitter-image",
  "/robots.txt",
  "/sitemap.xml",
]);

/**
 * Whether a page cache key belongs to a hot unfiltered route (top-level sections, share images, or
 * unfiltered archetype pages) that should be pinned ahead of long-tail card/deck/event scrapes during eviction.
 */
export function isPinnedKey(key: string): boolean {
  const pathAndSearch = key.split("\u0000")[4] ?? "";
  if (!pathAndSearch || filteredQuery(pathAndSearch)) return false;
  const q = pathAndSearch.indexOf("?");
  const pathname = q < 0 ? pathAndSearch : pathAndSearch.slice(0, q);
  if (PINNED_PATHS.has(pathname)) return true;
  return /^\/archetypes\/[^/]+$/.test(pathname);
}

/** Whether a URL points at a high-cardinality long-tail page (`/cards/<slug>`, `/decks/<id>`, `/events/<id>`). */
export function isLongTailPath(url: string): boolean {
  const q = url.indexOf("?");
  const pathname = q < 0 ? url : url.slice(0, q);
  if (isShareImagePath(pathname)) return false;
  return /^\/(cards|decks|events)\/[^/]+/.test(pathname);
}

/**
 * Token buckets for uncached renders of filtered URLs and cookie-less long-tail pages. Full-page
 * filtered loads (shared links, new-tab opens, and spoofed `Sec-Fetch-Site: same-origin` scrapers)
 * share a small budget; in-site RSC navigations (`rsc: 1`) from verified browsers (`ofm_s` cookie)
 * get a larger one, while cookie-less `rsc: 1` requests fall back to the tight shared overall budget.
 */
export interface FilteredThrottle {
  shared: { perClient: TokenBuckets; overall: TokenBuckets };
  site: { perClient: TokenBuckets; overall: TokenBuckets };
  image: { perClient: TokenBuckets; overall: TokenBuckets }; // share images of filtered links (an unfurl bot's second fetch)
  longTail: TokenBuckets; // global budget for cookie-less cold misses on /cards/*, /decks/*, /events/*
}

// Full-page filtered loads (shared links and non-RSC loads): 6 at once then one per 20 s per address,
// 15 at once then one per 4 s overall (5 Dec 2026: 14k-IP residential-proxy botnet at ~23 misses/min
// exhausted shared-CPU burst credits; 15/min max keeps CPU well under sustained baseline).
// In-site RSC navigations (`rsc: 1` with a verified browser cookie): 30 at once then one a second per
// address, 60 at once then two a second overall. Cookie-less `rsc: 1` requests share the tight `shared.overall`
// budget so a scraper spoofing `rsc: 1` without executing JS cannot drain CPU either. The per-address
// bucket of `site` only counts when the address is the visitor's (`trusted`: lib/client-ip.ts trustedClientIp).
// Cookie-less long-tail cold misses (/cards/*, /decks/*, /events/*): 30 at once then two a second overall
// (covers fresh search-engine visits and crawlers while capping 302-following botnets).
// Share images of filtered links (`/opengraph-image?rules=xpoint…`, lib/meta-preview.ts) have their own
// bucket: an unfurl bot (Discord, Slack…) fetches the page, then its image, from the same few addresses,
// and the image must not spend the page's budget. 12 at once then one per 10 s per address, one a second
// for everyone; past it the image opens unfiltered (the site's meta), never a 429 a bot would show as a
// broken preview. Each kept image is answered from the cache after that.
export function filteredThrottle(now?: () => number): FilteredThrottle {
  return {
    shared: { perClient: new TokenBuckets({ burst: 6, everyMs: 20_000, now }), overall: new TokenBuckets({ burst: 15, everyMs: 4_000, now }) },
    site: { perClient: new TokenBuckets({ burst: 30, everyMs: 1_000, now }), overall: new TokenBuckets({ burst: 60, everyMs: 500, now }) },
    image: { perClient: new TokenBuckets({ burst: 12, everyMs: 10_000, now }), overall: new TokenBuckets({ burst: 60, everyMs: 1_000, now }) },
    longTail: new TokenBuckets({ burst: 30, everyMs: 500, now }),
  };
}

export type FilteredGate =
  | null // render it
  | { status: 302; location: string } // open it without (some of) its filters
  | { status: 429; retryAfter: number } // a client navigation over its budget
  | { status: 400 }; // not a path on this site

/**
 * What to do with an uncached request for a filtered URL (`url` is the request's path and query).
 * - In-site RSC navigations (`rsc: 1`): verified browsers (`browser !== false`) use the site budget;
 *   cookie-less `rsc: 1` requests are shed under elevated/shed pressure and otherwise bounded by the
 *   tight `shared.overall` bucket so spoofing `rsc: 1` without running JS cannot exhaust CPU. Past it
 *   a 429 (the Next.js router then loads the page in full, which lands on the shared gate below and
 *   redirects cleanly when busy/over budget).
 * - Crawlers (BOT except link-preview unfurlers): redirected straight to the cached unfiltered URL
 *   (`robots.txt` already disallows `/*?`) without spending SQLite CPU or shared-link budget.
 * - Full-page filtered loads (shared links, new-tab clicks, or spoofed same-origin scrapers): keep only
 *   what `share` allows (lib/share-links.ts), then the small shared budget; past it, or while the
 *   database is busy or system pressure is elevated/shed, redirect to the cached unfiltered page with
 *   a removed-filters marker.
 */
export function gateFiltered(
  req: { headers: IncomingHttpHeaders },
  url: string,
  ip: string,
  o: {
    busy: boolean;
    share: (url: string) => ShareCheck;
    throttle: FilteredThrottle;
    base: string;
    trusted?: boolean;
    browser?: boolean;
    pressure?: Pressure;
  },
): FilteredGate {
  if (!filteredQuery(url)) return null;
  const q = url.indexOf("?");
  if (isShareImagePath(q < 0 ? url : url.slice(0, q))) return gateImage(url, ip, o);
  const pressure = o.pressure ?? "normal";
  const site = fromSite(req);
  let to: string | null = null;
  if (site) {
    if (o.browser === false) {
      if (pressure === "normal" && !o.busy && o.throttle.shared.overall.take("all")) return null;
      return { status: 429, retryAfter: 30 };
    }
    const b = o.throttle.site;
    if ((o.trusted === false || b.perClient.take(ip)) && b.overall.take("all")) return null;
    return { status: 429, retryAfter: 30 };
  } else if (isFilteredCrawler(req)) {
    to = unfilteredUrl(url);
  } else {
    const shared = o.share(url);
    if (shared.url !== url) to = `${shared.url}${shared.dropped.length ? removedMarker(url) : ""}`;
    else if (o.busy || pressure !== "normal" || !o.throttle.shared.perClient.take(ip) || !o.throttle.shared.overall.take("all")) to = `${unfilteredUrl(url)}${removedMarker(url)}`;
    else return null;
  }
  const location = safeLocation(to, o.base);
  return location === null ? { status: 400 } : { status: 302, location };
}

/**
 * Whether an uncached long-tail page (`/cards/*`, `/decks/*`, `/events/*`) may render now.
 * Verified browser sessions (`ofm_s` cookie) always pass; cookie-less cold misses are refused while
 * busy or under elevated/shed pressure, and otherwise bounded by the global `longTail` token bucket
 * so a 302-following botnet cannot churn cold card/deck pages.
 */
export function allowLongTailMiss(
  url: string,
  o: { browser: boolean; pressure: Pressure; busy: boolean; throttle: FilteredThrottle },
): boolean {
  if (!isLongTailPath(url) || o.browser) return true;
  if (o.pressure !== "normal" || o.busy) return false;
  return o.throttle.longTail.take("all");
}

/**
 * A share image with filters (lib/meta-preview.ts writes them through lib/share-links.ts, so a page's own
 * og:image URL is already canonical): from anywhere, only what a shared link keeps, in canonical order (one
 * redirect otherwise), then the image budget; past it, or while the database is busy, the image without
 * its filters. No removed-filters marker: nobody reads an image's fragment.
 */
function gateImage(url: string, ip: string, o: { busy: boolean; share: (url: string) => ShareCheck; throttle: FilteredThrottle; base: string }): FilteredGate {
  const shared = o.share(url);
  let to: string;
  if (shared.url !== url) to = shared.url;
  else if (o.busy || !o.throttle.image.perClient.take(ip) || !o.throttle.image.overall.take("all")) to = unfilteredUrl(url);
  else return null;
  const location = safeLocation(to, o.base);
  return location === null ? { status: 400 } : { status: 302, location };
}

/** Connections kept for unfiltered pages: a filtered render is refused when fewer than this many are free. */
export const FILTERED_RESERVE = 2;

/** Whether a filtered render would eat into the connections kept for unfiltered pages (lib/page-cache.ts). */
export function reserveFull(db: { running: number; waiting: number; max: number }, reserve = FILTERED_RESERVE): boolean {
  return db.waiting > 0 || db.running >= Math.max(1, db.max - reserve);
}
