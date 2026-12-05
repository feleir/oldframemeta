// The service worker: the table view and saved decks offline, and a copy of the deck pages a visitor opened.
// Registered only by production builds (components/site/ServiceWorker.tsx). The rules (what is kept, what never
// is) are public/sw-rules.js, unit-tested; this file only applies them. README "Offline and table view".
//
//   static  /_next/static/* (content-hashed): cache first, at most MAX_STATIC kept
//   asset   the icons, /icon.svg, the manifest: stale-while-revalidate (the same URL across deploys)
//   shell   /table, /offline: from the cache, refreshed in the background (fetched without cookies, so a signed-in
//           visitor's request is never what is kept); fetched at install and again at activate, with their CSS and
//           JS, which they keep in the shell cache (never trimmed; files no shell page loads any more are dropped)
//   page    a deck page: stale-while-revalidate (the cached copy, refreshed by the same request) only when the copy
//           was made under the visitor's current choices (format, currency, CE: proxy.ts `x-ofm-mode`, worked out
//           here from the cookies: cookieStore, else what the last page told the worker); else, or with the
//           choices unknown, the network first and the copy only when it fails. The last MAX_PAGES are kept.
//   build   /build (per format: /build and /build?format=oldschool): the network, the cached copy only when it fails
// A navigation that fails with nothing cached gets /offline (the saved decks, each in table view).
// No request is added to a navigation: the cached answer and the refresh are the one request the browser made.
// Only when a newly kept page loads a CSS or JS file not yet cached is that file fetched, once.
importScripts("/sw-rules.js");
const R = self.OFM_SW;

self.addEventListener("install", (event) => {
  // A first install has nothing to wait for; an update waits (see "message") so open tabs keep the worker they started with.
  event.waitUntil(precache().catch(() => null));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(R.stale(names).map((n) => caches.delete(n)));
      await self.clients.claim();
      // The shell again, with this deploy's chunks (install may have run long before, or been offline).
      await precache().catch(() => null);
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data) return;
  // A page asks the waiting worker to take over once it has loaded; it does so only when that page is the only one
  // open, so no other tab finds its worker changed under it.
  if (data.type === "skip-waiting") {
    event.waitUntil(
      self.clients.matchAll({ type: "window" }).then((list) => {
        if (list.length <= 1) return self.skipWaiting();
      }),
    );
  }
  // A page's cookies (document.cookie), on load and whenever they may have changed: kept for browsers without
  // cookieStore, so the choices survive the worker's restarts.
  if (data.type === "choices" && typeof data.cookie === "string") event.waitUntil(saveChoices(R.cookiesOf(data.cookie)).catch(() => null));
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const kind = R.classify({ url: req.url, method: req.method, mode: req.mode, headers: req.headers }, self.location.origin);
  if (!kind) return; // the browser's own handling: never answered from, nor kept in, these caches
  if (kind === "static") event.respondWith(fromStatic(req));
  else if (kind === "asset") event.respondWith(asset(event, req));
  else if (kind === "shell") event.respondWith(shell(event, req));
  else if (kind === "page") event.respondWith(page(event, req));
  else event.respondWith(build(event, req));
});

async function precache() {
  const cache = await caches.open(R.CACHES.shell);
  for (const path of R.SHELL) {
    const res = await fetch(path, { credentials: "omit", cache: "no-cache" });
    await keep(cache, R.keyOf(new URL(path, self.location.origin).href, "shell"), res, "shell");
  }
}

/** Keeps a page response (when the rules allow) and caches the CSS/JS it loads that are not cached yet. */
async function keep(cache, key, res, kind) {
  if (!R.storable(res, kind)) return false;
  const html = await res.clone().text();
  await cache.put(key, res);
  await cacheAssets(R.assetUrls(html), R.assetCache(kind));
  if (R.assetCache(kind) === R.CACHES.shell) await pruneShell(cache);
  return true;
}

async function cacheAssets(paths, name) {
  const cache = await caches.open(name);
  for (const p of paths) {
    if (await cache.match(p)) continue;
    try {
      // The shell's own copy: from the static cache when it is there, else the network.
      const shared = name === R.CACHES.static ? null : await (await caches.open(R.CACHES.static)).match(p);
      const r = shared || (await fetch(p));
      if (R.storable(r, "static")) await cache.put(p, r);
    } catch {
      return; // offline: the next visit fetches them
    }
  }
  if (name === R.CACHES.static) await trim(cache, R.MAX_STATIC);
}

/** Drops the shell cache's files that none of its pages loads any more (an earlier deploy's chunks). */
async function pruneShell(cache) {
  const keys = await cache.keys();
  const used = [];
  for (const k of keys) {
    const path = new URL(k.url).pathname;
    if (path.indexOf("/_next/static/") === 0 || path === R.CHOICES_KEY) continue;
    const res = await cache.match(k);
    if (res) for (const a of R.assetUrls(await res.text())) used.push(a);
  }
  await Promise.all(R.unusedShellAssets(keys.map((k) => k.url), used).map((u) => cache.delete(u)));
}

async function trim(cache, max) {
  const keys = await cache.keys();
  await Promise.all(R.overflow(keys, max).map((k) => cache.delete(k)));
}

async function fromStatic(req) {
  const cache = await caches.open(R.CACHES.static);
  const hit = (await cache.match(req, { ignoreVary: true })) || (await (await caches.open(R.CACHES.shell)).match(req, { ignoreVary: true }));
  if (hit) return hit;
  const res = await fetch(req);
  if (R.storable(res, "static")) {
    const copy = res.clone();
    cache.put(req, copy).then(() => trim(cache, R.MAX_STATIC)).catch(() => null);
  }
  return res;
}

/** An unhashed file (icons, manifest): the cached copy at once, refreshed by the same request; the network without one. */
async function asset(event, req) {
  const cache = await caches.open(R.CACHES.static);
  const hit = await cache.match(req, { ignoreVary: true });
  const fresh = request(event, req, undefined, async (res) => {
    if (R.storable(res, "asset")) {
      await cache.put(req, res);
      await trim(cache, R.MAX_STATIC);
    }
  });
  fresh.catch(() => null);
  if (hit) return hit;
  return fresh;
}

async function offline() {
  const cache = await caches.open(R.CACHES.shell);
  const hit = await cache.match(R.keyOf(new URL("/offline", self.location.origin).href, "shell"));
  return hit || new Response("<!doctype html><meta charset=utf-8><title>Offline</title><p>You're offline.</p>", { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}

const choicesUrl = () => new URL(R.CHOICES_KEY, self.location.origin).href;

async function saveChoices(cookies) {
  const cache = await caches.open(R.CACHES.shell);
  await cache.put(choicesUrl(), new Response(JSON.stringify(cookies), { headers: { "content-type": "application/json" } }));
}

/** The visitor's choice cookies ({ fmt, currency, ce }): cookieStore where the browser has it, else what a page last said; null unknown. */
async function choiceCookies() {
  if (self.cookieStore && typeof self.cookieStore.get === "function") {
    try {
      const names = [R.COOKIES.format, R.COOKIES.currency, R.COOKIES.ce];
      const got = await Promise.all(names.map((n) => self.cookieStore.get(n)));
      const out = {};
      names.forEach((n, i) => {
        if (got[i] && typeof got[i].value === "string") out[n] = got[i].value;
      });
      return out;
    } catch {
      // fall back to what the pages said
    }
  }
  try {
    const res = await (await caches.open(R.CACHES.shell)).match(choicesUrl());
    return res ? await res.json() : null;
  } catch {
    return null;
  }
}

/**
 * The navigation's one network request; `after` gets a copy of its answer once it is in (kept alive by the event),
 * while the answer itself goes to the page without waiting for the caching.
 */
function request(event, input, init, after) {
  const p = fetch(input, init);
  // Registered first, so the copy is taken before the page reads the body.
  event.waitUntil(p.then((res) => after(res.clone())).catch(() => null));
  return p;
}

async function shell(event, req) {
  const cache = await caches.open(R.CACHES.shell);
  const key = R.keyOf(req.url, "shell");
  const hit = await cache.match(key);
  // Made without cookies: the shell is the same for everyone (the list comes from the link or this browser), and
  // so a signed-in visitor's answer is never what is kept.
  const fresh = request(event, key, { credentials: "omit", cache: "no-cache" }, (res) => keep(cache, key, res, "shell"));
  fresh.catch(() => null); // answered from the cache: a failed refresh is nobody's error
  if (hit) return hit;
  try {
    return await fresh;
  } catch {
    return offline();
  }
}

async function page(event, req) {
  const cache = await caches.open(R.CACHES.pages);
  const key = R.keyOf(req.url, "page");
  const [hit, cookies] = await Promise.all([cache.match(key), choiceCookies()]);
  const fresh = request(event, req, undefined, async (res) => {
    if (R.storable(res, "page")) {
      await cache.delete(key); // re-added last: the most recently opened is kept longest
      await keep(cache, key, res, "page");
      await trim(cache, R.MAX_PAGES);
    } else if (res.status === 200 || res.status === 404) {
      await cache.delete(key); // signed in (private), gone, or no longer cacheable: no stale copy left behind
    }
  });
  fresh.catch(() => null);
  const expected = R.expectedMode(req.url, req.referrer, self.location.origin, cookies);
  if (hit && R.pageAnswer(hit.headers.get("x-ofm-mode"), expected) === "cache") return hit;
  try {
    return await fresh;
  } catch {
    return hit || offline(); // offline: the copy whatever it was made under, rather than nothing
  }
}

function buildKey(rawUrl, format) {
  const base = R.keyOf(rawUrl, "build");
  return format === "oldschool" ? `${base}?format=oldschool` : base;
}

function formatOfBuild(req, cookies) {
  const u = new URL(req.url);
  const asked = u.searchParams.get("format");
  if (asked === "oldschool" || asked === "premodern") return asked;
  const mode = R.expectedMode(req.url, req.referrer, self.location.origin, cookies);
  if (mode) return mode.indexOf("oldschool.") === 0 ? "oldschool" : "premodern";
  if (cookies && cookies[R.COOKIES.format] === "oldschool") return "oldschool";
  return "premodern";
}

function isPlainBuild(rawUrl) {
  const keys = Array.from(new URL(rawUrl).searchParams.keys());
  return keys.length === 0 || (keys.length === 1 && keys[0] === "format");
}

async function build(event, req) {
  const cache = await caches.open(R.CACHES.shell);
  const cookies = await choiceCookies();
  const reqFormat = formatOfBuild(req, cookies);
  // Keep one plain builder copy per format (/build and /build?format=oldschool): it opens the deck from the
  // fragment or this browser's saved decks, and matching the format prevents an offline format-mismatch reload loop.
  const plain = isPlainBuild(req.url);
  try {
    return await request(event, req, undefined, (r) => {
      if (!plain) return null;
      const mode = r.headers.get("x-ofm-mode");
      const resFormat = mode ? (mode.indexOf("oldschool.") === 0 ? "oldschool" : "premodern") : reqFormat;
      return keep(cache, buildKey(req.url, resFormat), r, "build");
    });
  } catch {
    return (await cache.match(buildKey(req.url, reqFormat))) || offline();
  }
}
