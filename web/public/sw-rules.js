// The service worker's decisions (public/sw.js), as plain functions with no browser state: which requests it
// may answer from its caches, which responses it may keep, and the static files a page needs. Plain JavaScript
// (no build step), loaded by the worker with importScripts and by lib/__tests__/sw-rules.test.ts with require.
//
// What is kept, and why only this (README "Offline and table view"):
//   static  /_next/static/* (content-hashed, so a copy never goes stale): cache first, the last MAX_STATIC
//   asset   the icons, /icon.svg, the manifest (same URL across deploys): stale-while-revalidate
//   shell   /table and /offline: client pages that read the list from the link or this browser's saved decks;
//           they and /build keep their CSS and JS in the shell cache, never trimmed (assetCache)
//   build   /build: the builder, kept on each visit, answered from the cache only when the network fails
//   page    a deck page (/decks/<id>) the visitor opened: the last MAX_PAGES of them, each with the visitor's
//           choices it was made under (proxy.ts `x-ofm-mode`, modeKey here), shown from the cache only under the
//           same choices (pageAnswer)
// Never: anything but a same-origin GET; /api/*; a Next.js RSC fetch (the `RSC` header, an `_rsc` query, a router
// prefetch), whose answer is not the page's HTML; a response marked private/no-store by the site (Next.js's own
// default header on every dynamic page aside, which is the same for every visitor: lib/page-cache-rules.ts
// NEXT_DYNAMIC_CACHE_CONTROL), or `x-no-page-cache`; a redirect, an error.
(function (root) {
  "use strict";

  /** Bump when what the caches hold changes shape: activate deletes every ofm-* cache not named here. */
  var VERSION = "v2";
  var CACHES = { static: "ofm-static-" + VERSION, shell: "ofm-shell-" + VERSION, pages: "ofm-pages-" + VERSION };
  var MAX_PAGES = 30;
  var MAX_STATIC = 400;
  /** The pages fetched at install: the table view and the offline page (with their CSS and JS). */
  var SHELL = ["/table", "/offline"];
  var NEXT_DYNAMIC_CACHE_CONTROL = "private, no-cache, no-store, max-age=0, must-revalidate";
  var PERSONAL = ["/api"];
  var STATIC_FILES = ["/icon.svg", "/apple-icon.png", "/favicon.ico", "/manifest.webmanifest"];
  /** The cookies of the visitor's choices (lib/request-mode.ts FORMAT_COOKIE, CURRENCY_COOKIE, CE_COOKIE). */
  var COOKIES = { format: "fmt", currency: "currency", ce: "ce" };
  /** Where the worker keeps the choices a page last told it (in the shell cache), for browsers without cookieStore. */
  var CHOICES_KEY = "/__ofm-sw/choices";

  function lower(s) {
    return String(s || "").toLowerCase();
  }
  function under(path, base) {
    var p = lower(path);
    return p === base || p.indexOf(base + "/") === 0;
  }

  /** A header reader over a Headers object or a plain { name: value } object. */
  function getter(headers) {
    if (!headers) return function () { return null; };
    if (typeof headers.get === "function") return function (n) { return headers.get(n); };
    var map = {};
    Object.keys(headers).forEach(function (k) { map[k.toLowerCase()] = headers[k]; });
    return function (n) { var v = map[n.toLowerCase()]; return v === undefined ? null : v; };
  }

  /** A Next.js router request (RSC payload or prefetch), never answered with a page's HTML nor kept as one. */
  function isRsc(url, headers) {
    var get = getter(headers);
    return url.searchParams.has("_rsc") || get("rsc") !== null || get("next-router-prefetch") !== null || get("next-router-state-tree") !== null || get("next-router-segment-prefetch") !== null;
  }

  /**
   * What the worker does with a request: "static", "asset", "shell", "build", "page", or null (left to the browser).
   * `req` is { url, method, mode, headers }; `origin` the site's.
   */
  function classify(req, origin) {
    var url;
    try {
      url = new URL(req.url);
    } catch {
      return null;
    }
    if ((req.method || "GET") !== "GET" || url.origin !== origin) return null;
    var path = url.pathname;
    for (var i = 0; i < PERSONAL.length; i++) if (under(path, PERSONAL[i])) return null;
    if (isRsc(url, req.headers)) return null;
    if (path.indexOf("/_next/static/") === 0) return "static";
    if (path.indexOf("/icons/") === 0 || STATIC_FILES.indexOf(path) >= 0) return "asset";
    if (req.mode !== "navigate") return null;
    if (path === "/table" || path === "/offline") return "shell";
    if (path === "/build") return "build";
    if (/^\/decks\/\d+$/.test(path)) return "page";
    return null;
  }

  /** The cache key of a page request: its URL without the fragment (shell pages: without the query too). */
  function keyOf(rawUrl, kind) {
    var url = new URL(rawUrl);
    url.hash = "";
    if (kind === "shell" || kind === "build") url.search = "";
    return url.href;
  }

  /** A static file (hashed or not), as opposed to a page. */
  function isFile(kind) {
    return kind === "static" || kind === "asset";
  }

  /** Whether a Cache-Control value lets the worker keep a page ("page" kinds) or a static file. */
  function cacheControlAllows(value, kind) {
    var v = lower(value).trim();
    if (!v) return true;
    if (!isFile(kind) && v === NEXT_DYNAMIC_CACHE_CONTROL) return true;
    return !/(^|[,\s])(private|no-store)([,\s=]|$)/.test(v);
  }

  /**
   * Whether the worker may keep this response for a request of `kind`. `res` is { status, ok, type, redirected,
   * headers } (a Response will do).
   */
  function storable(res, kind) {
    if (!res || !kind || res.status !== 200 || res.redirected) return false;
    if (res.type && res.type !== "basic" && res.type !== "default") return false;
    var get = getter(res.headers);
    if (!cacheControlAllows(get("cache-control"), kind)) return false;
    var np = get("x-no-page-cache");
    if (np !== null && np !== "0") return false;
    if (lower(get("vary")).indexOf("*") >= 0) return false;
    if (!isFile(kind) && lower(get("content-type")).indexOf("text/html") !== 0) return false;
    return true;
  }

  /** The /_next/static/ files a page's HTML loads (stylesheets, scripts, preloaded fonts), each once, same-origin paths. */
  function assetUrls(html) {
    var out = [];
    var re = /(?:src|href)="(\/_next\/static\/[^"?#]+)"/g;
    var m;
    while ((m = re.exec(String(html || "")))) if (out.indexOf(m[1]) < 0) out.push(m[1]);
    return out;
  }

  /** The keys to delete so `keys` (oldest first, as Cache.keys gives them) holds at most `max`. */
  function overflow(keys, max) {
    return keys.length > max ? keys.slice(0, keys.length - max) : [];
  }

  /**
   * The cache a kept page's CSS and JS go to: the shell's own for the pages that must open offline (/table, /offline,
   * /build), which trim never touches; the shared static cache (the last MAX_STATIC) for a deck page's.
   */
  function assetCache(kind) {
    return kind === "shell" || kind === "build" ? CACHES.shell : CACHES.static;
  }

  /**
   * The shell cache's files no kept shell page loads any more (a deploy changed its chunks): `keys` are the cache's
   * URLs, `used` the asset paths of the pages in it (assetUrls). Pages and the choices entry are never in the list.
   */
  function unusedShellAssets(keys, used) {
    return keys.filter(function (k) {
      var path;
      try {
        path = new URL(k).pathname;
      } catch {
        path = String(k);
      }
      return path.indexOf("/_next/static/") === 0 && used.indexOf(path) < 0;
    });
  }

  // --- the visitor's choices: which kept deck page may be shown -----------------------------------------------------

  function validFormat(v) {
    return v === "oldschool" || v === "premodern" ? v : null;
  }
  function validCurrency(v) {
    return v === "usd" || v === "eur" ? v : "";
  }
  function validCe(v) {
    return v === "1" || v === "0" ? v : "";
  }

  /**
   * The choices a page answer depends on, as proxy.ts sends them in `x-ofm-mode`: the format (lib/request-mode.ts:
   * `?format=`, else the format of the same-site page linking here, else the `fmt` cookie), then the currency and CE
   * the visitor chose (`?cur=` / `?ce=`, else their cookies; "" for none, which leaves it to Accept-Language and the
   * format's default, the same for this browser each time).
   */
  function modeKey(format, currency, ce) {
    return (validFormat(format) || "premodern") + "." + validCurrency(currency) + "." + validCe(ce);
  }

  /**
   * The `x-ofm-mode` the server would answer a navigation with, from the request and the visitor's cookies
   * ({ fmt, currency, ce } values, undefined for none); null when the cookies are not known (`cookies` null).
   */
  function expectedMode(rawUrl, referrer, origin, cookies) {
    if (!cookies) return null;
    var url;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }
    var sp = url.searchParams;
    var format = validFormat(sp.get("format"));
    if (!format && referrer) {
      try {
        var ref = new URL(referrer);
        if (ref.origin === origin) format = validFormat(ref.searchParams.get("format"));
      } catch {
        // not a URL: no format from it
      }
    }
    if (!format) format = cookies[COOKIES.format] === "oldschool" ? "oldschool" : "premodern";
    var cur = validCurrency(sp.get("cur")) || validCurrency(cookies[COOKIES.currency]);
    var ce = validCe(sp.get("ce")) || validCe(cookies[COOKIES.ce]);
    return modeKey(format, cur, ce);
  }

  /** The choices cookies out of a `document.cookie` string, as expectedMode reads them. */
  function cookiesOf(text) {
    var out = {};
    String(text || "")
      .split(";")
      .forEach(function (part) {
        var i = part.indexOf("=");
        if (i < 0) return;
        var k = part.slice(0, i).trim();
        if (k !== COOKIES.format && k !== COOKIES.currency && k !== COOKIES.ce) return;
        try {
          out[k] = decodeURIComponent(part.slice(i + 1).trim());
        } catch {
          // a malformed value: as if unset
        }
      });
    return out;
  }

  /**
   * A kept deck page's answer: "cache" (shown at once, refreshed by the same request) only when it was made under the
   * choices this request carries; else "network" (the cached copy only when the network fails). Unknown choices
   * (no cookieStore and no page has told the worker yet) or a copy without its mode: the network first.
   */
  function pageAnswer(hitMode, expected) {
    return hitMode && expected && hitMode === expected ? "cache" : "network";
  }

  /** The caches activate deletes: this site's from another version (another site's on the origin are left alone). */
  function stale(names) {
    var keep = [CACHES.static, CACHES.shell, CACHES.pages];
    return names.filter(function (n) { return n.indexOf("ofm-") === 0 && keep.indexOf(n) < 0; });
  }

  var rules = {
    VERSION: VERSION,
    CACHES: CACHES,
    MAX_PAGES: MAX_PAGES,
    MAX_STATIC: MAX_STATIC,
    SHELL: SHELL,
    COOKIES: COOKIES,
    CHOICES_KEY: CHOICES_KEY,
    NEXT_DYNAMIC_CACHE_CONTROL: NEXT_DYNAMIC_CACHE_CONTROL,
    isRsc: isRsc,
    classify: classify,
    keyOf: keyOf,
    cacheControlAllows: cacheControlAllows,
    storable: storable,
    assetUrls: assetUrls,
    overflow: overflow,
    assetCache: assetCache,
    unusedShellAssets: unusedShellAssets,
    modeKey: modeKey,
    expectedMode: expectedMode,
    cookiesOf: cookiesOf,
    pageAnswer: pageAnswer,
    stale: stale,
  };
  if (typeof module === "object" && module.exports) module.exports = rules;
  else root.OFM_SW = rules;
})(typeof self !== "undefined" ? self : this);
