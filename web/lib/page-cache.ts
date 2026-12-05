// Rendered pages, kept per data version. The data only changes when the refresh job runs metasql
// (`sync_info.synced_at`); lib/db.ts `dataVersion` reads it. So a page rendered once is the same for every later request with the same URL (path
// and query), format, currency and kind under that version: the full page, or the RSC payload of a client
// navigation, which also depends on the page the router comes from (its headers are part of the key, as in
// Next.js's own Vary).
//
// It sits in front of Next.js: installed from instrumentation.ts, it sees each request before
// the Next.js handler does. A hit is written straight from memory, gzip bytes and headers as
// Next.js sent them, plus the cookies proxy.ts would set (lib/request-mode.ts decides both); a
// miss goes to Next.js as usual and what it writes is kept on the way out. (Inside proxy.ts a
// hit would cost a gzip pass per request: Next.js drops a proxy response's Content-Encoding and
// compresses it again.) Only clean 200s are kept: not /api/* (the health check, the suggestion
// form), not static files, not a response that sets another cookie, not a page rendered while
// a query failed (the error page), not a response marked private by its own Cache-Control or
// `x-no-page-cache: 1` (lib/page-cache-rules.ts has the rules and why Next.js's default
// `private, no-store` on every page is still kept).
//
// Stale-while-revalidate (since the incident of 21 Nov 2026, docs/incidents/2026-11-21-site-busy-during-rollout.md;
// the rules are in lib/page-store.ts). A new data version does not drop the pages: each old one is served at once
// as "stale" and re-rendered in the background, by the site asking itself over 127.0.0.1 with the request's own
// keyed headers (lib/page-cache-rules.ts replayHeaders) and a secret header (REVALIDATE_HEADER). At most
// PAGE_CACHE_REVALIDATE (default 2) such renders run at once, the warm-up's included, and none starts while queries
// wait for their turn in lib/db.ts's gate (the render budget visitors use). The fresh copy replaces the stale one only
// when it is a clean 200; a 500, a timeout or a page with a failed query keeps the stale copy (tried again after a
// minute); a clean 404 or redirect (a hidden event, a merged archetype) drops it, so the next request gets that. A page is served stale for at most PAGE_CACHE_STALE_MIN minutes (default 30) after its version was
// replaced (or after its 6-hour TTL: the footer's data age); then it is dropped and rendered on demand as before.
// The `x-page-cache` header (and so the `pv` log lines, lib/pageviews.ts) says hit, stale, miss, or revalidate (the
// site's own re-render). A stale answer that a shared cache could keep goes out with a one-minute Cache-Control
// (staleCacheControl).
// Bounded by PAGE_CACHE_MB of compressed bytes (default 64) and PAGE_CACHE_ENTRIES pages (default 4000): expired
// pages go first, then stale ones, then fresh ones, least recently used first.
// PAGE_CACHE=0 turns it off (as does `next dev`). lib/warm.ts re-renders the most visited pages, one at a time,
// after a start and after each new version (a page that is already fresh is a hit and costs nothing).
//
// Across plain restarts (since 21 Nov 2026, branch claude/page-cache-persist): with PAGE_CACHE_DIR set (a Fly volume,
// web/fly.toml), every kept page is also written to disk, and the disk copy goes when the page leaves memory
// (lib/page-disk.ts has the format and rules; the same PAGE_CACHE_MB budget bounds it). At start, before the server
// answers, the pages this build rendered are read back with the data version that was current; another build's are
// deleted, so a deploy still starts cold. Until the database has answered once, they are served only as stale
// (staleCacheControl), and nothing rendered meanwhile is kept. Then (`refreshVersion`, lib/page-store.ts
// firstVersion): the same version makes them hits with no further query; a data load while the site was down makes
// them stale within PAGE_CACHE_STALE_MIN. Older versions keep their replacement times across the restart. Unset,
// pages are in memory only.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { hasBrowserToken } from "./browser-token";
import { busyBody } from "./busy-page";
import { nameKey } from "./card-names";
import { clientIp, trustedClientIp } from "./client-ip";
import { allIn, allInUncached, availableFormats, dataVersion, dbBusy, queryErrors } from "./db";
import type { GameFormat } from "./formats";
import { currentPressure } from "./load-shed";
import { siteMeta } from "./queries/site-meta";
import {
  allowLongTailMiss,
  FILTERED_RESERVE,
  filteredThrottle,
  gateFiltered,
  header,
  isPinnedKey,
  keepable,
  keyOf,
  pageBytes,
  reserveFull,
  replayHeaders,
  REVALIDATE_HEADER,
  sameSecret,
  siteImageKeys,
  staleCacheControl,
  type FilteredThrottle,
} from "./page-cache-rules";
import { PageDisk, type KeptPage } from "./page-disk";
import { firstVersion, PageStore, RenderEnd, RevalidateQueue, renderOutcome } from "./page-store";
import { BOT } from "./pageviews";
import { processSingleton } from "./process-singleton";
import { COOKIE_MAX_AGE, filteredQuery, unfilteredUrl } from "./request-mode";
import { isShareImagePath, shareCheck, type ShareBounds } from "./share-links";
import { SITE_HOST, SITE_URL } from "./site";
import { slugify } from "./slug";

const MAX_BYTES = (Number(process.env.PAGE_CACHE_MB) || 64) * 1024 * 1024;
const MAX_ENTRIES = Number(process.env.PAGE_CACHE_ENTRIES) || 4000;
const MAX_PAGE = 4 * 1024 * 1024; // bytes as sent; larger pages are served but not kept
const TTL_MS = 6 * 3600_000;
const MAX_STALE_MS = (Number(process.env.PAGE_CACHE_STALE_MIN) || 30) * 60_000;
const CHECK_MS = 60_000; // how often a request makes db.ts re-read sync_info (it reads at most once a minute anyway)
const BACKGROUND = Number(process.env.PAGE_CACHE_REVALIDATE) || 2; // the site's own renders at once (re-renders and warm-up)
const QUEUE_MAX = 500; // stale pages waiting for a re-render; past it a stale hit queues nothing (a later one will)
const BUSY_RETRY_MS = 2_000; // queries waiting in lib/db.ts's gate: look again this much later
// How long a background re-render request waits for its answer: long, so the request normally ends with the render
// (its turn is held that long). PAGE_CACHE_REPLAY_TIMEOUT_MS shortens it (the hand check of a lost asker).
const REPLAY_TIMEOUT_MS = Number(process.env.PAGE_CACHE_REPLAY_TIMEOUT_MS) || 5 * 60_000;
// After the asker of the site's own re-render went away, how long its turn waits for Next.js to end the response:
// longer than any query it started may run (DB_QUERY_TIMEOUT_MS, 20 s) after waiting its turn (DB_MAX_WAIT_MS, 15 s).
const ABANDONED_MS = 60_000;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const DISK_DIR = process.env.PAGE_CACHE_DIR || null; // kept pages on disk across restarts (lib/page-disk.ts); unset: off

type Page = KeptPage;
interface State {
  installed: boolean;
  checkedAt: number;
  store: PageStore<Page>; // the pages and the data version they are current for (lib/page-store.ts)
  inflight: Map<string, (() => void)[]>; // requests waiting for the same page to finish rendering
  onLoad: ((synced: string) => void)[];
  bounds: Map<GameFormat, ShareBounds>; // what a shared link may keep, per format (lib/share-links.ts)
  boundsLoading: Promise<void> | null; // a load of `bounds` under way
  throttle: FilteredThrottle; // uncached renders of filtered URLs, per address and for everyone (lib/page-cache-rules.ts)
  secret: string; // the value of REVALIDATE_HEADER: the site asking itself
  queue: RevalidateQueue; // stale pages to re-render in the background
  replaying: number; // background re-render requests under way
  slots: number; // the site's own renders under way (background re-renders and the warm-up), at most BACKGROUND
  slotWaiters: (() => void)[];
  pumpTimer: NodeJS.Timeout | null;
  disk: PageDisk | null; // the pages on disk (PAGE_CACHE_DIR), once opened at start
  diskVersion: string | null; // the version the pages read from disk were current for, until the database confirms one
}
const state = processSingleton<State>("pageCache", () => ({
  installed: false,
  checkedAt: 0,
  store: new PageStore<Page>({
    maxBytes: MAX_BYTES,
    maxEntries: MAX_ENTRIES,
    ttlMs: TTL_MS,
    maxStaleMs: MAX_STALE_MS,
    isPinned: isPinnedKey,
    onPut: (key, page) => state.disk?.write(key, page as Page),
    onDrop: (key) => state.disk?.remove(key),
  }),
  inflight: new Map(),
  onLoad: [],
  bounds: new Map(),
  boundsLoading: null,
  throttle: filteredThrottle(),
  secret: randomBytes(18).toString("base64url"),
  queue: new RevalidateQueue(QUEUE_MAX),
  replaying: 0,
  slots: 0,
  slotWaiters: [],
  pumpTimer: null,
  disk: null,
  diskVersion: null,
}));

/** Read what shared links may keep (months with data, card names, archetype slugs) for each format. */
async function loadShareBounds() {
  for (const fmt of await availableFormats()) {
    const [meta, cards, archs] = await Promise.all([
      siteMeta(fmt).catch(() => null),
      allInUncached<{ oracle_id: string; name: string }>(fmt, "SELECT oracle_id, name FROM cards"),
      allIn<{ name: string }>(fmt, "SELECT name FROM archetypes"),
    ]);
    let lo = meta?.first_month ?? null;
    let hi = meta?.last_month ?? null;
    let countryNames = meta ? meta.countries.map((c) => c.country) : null;
    if (!lo || !hi || !countryNames) {
      const [months, countries] = await Promise.all([
        !lo || !hi
          ? allIn<{ lo: string | null; hi: string | null }>(fmt, "SELECT substr(MIN(date), 1, 7) AS lo, substr(MAX(date), 1, 7) AS hi FROM events WHERE date IS NOT NULL")
          : Promise.resolve([{ lo, hi }]),
        countryNames
          ? Promise.resolve([])
          : allIn<{ country: string }>(fmt, "SELECT DISTINCT country FROM events WHERE country IS NOT NULL"),
      ]);
      lo ??= months[0]?.lo ?? null;
      hi ??= months[0]?.hi ?? null;
      countryNames ??= countries.map((c) => c.country);
    }
    if (!lo || !hi) continue;
    const byName = new Map(cards.map((c) => [nameKey(c.name), c.name]));
    const byId = new Map(cards.map((c) => [c.oracle_id, c.name]));
    const slugs = new Set(archs.map((a) => slugify(a.name)));
    const byCountry = new Map(countryNames.map((c) => [c.toLowerCase(), c]));
    state.bounds.set(fmt, {
      first: lo,
      last: hi,
      card: (v) => (v.length > 200 ? null : (byName.get(nameKey(v)) ?? byId.get(v) ?? null)),
      archetype: (s) => slugs.has(s),
      country: (c) => byCountry.get(c.toLowerCase()) ?? null,
    });
  }
}

/**
 * What a shared link may keep in `fmt` (lib/share-links.ts), for the share previews (lib/meta-preview.ts): the
 * cache's own copy, read after each data load, or read now when the cache has none (`next dev`, PAGE_CACHE=0,
 * the first requests after a start). Null when the data has no months.
 */
export async function shareBoundsFor(fmt: GameFormat): Promise<ShareBounds | null> {
  if (!state.bounds.has(fmt)) {
    state.boundsLoading ??= loadShareBounds().finally(() => (state.boundsLoading = null));
    await state.boundsLoading.catch((e) => console.error("page cache: share bounds:", (e as Error).message));
  }
  return state.bounds.get(fmt) ?? null;
}

/** Pages kept, their bytes (compressed) and how many are stale, for the warm-up log. */
export function pageCacheStats(): { pages: number; bytes: number; stale: number } {
  return state.store.stats();
}

/** Run `fn` with the new data version each time one is noticed (lib/warm.ts). */
export function onDataLoad(fn: (synced: string) => void) {
  state.onLoad.push(fn);
}

/** The header that makes a request from this machine render its page anew and keep it (lib/warm.ts). */
export function revalidateHeader(): [string, string] {
  return [REVALIDATE_HEADER, state.secret];
}

/** Adopt the database's current data version; the pages of the previous one stay, served stale while re-rendered. */
export async function refreshVersion(): Promise<string | null> {
  state.checkedAt = Date.now();
  const { synced } = await dataVersion();
  if (synced !== null) {
    const first = state.store.current === null;
    const was = state.diskVersion;
    const fromDisk = first && was !== null ? firstVersion(was, synced) : null;
    state.diskVersion = null;
    const changed = state.store.setVersion(synced);
    if (changed) void state.disk?.saveVersions(state.store.current, state.store.superseded);
    if (fromDisk) {
      console.log(
        fromDisk === "fresh"
          ? `page cache: data version ${synced} confirmed, ${state.store.pages.size} pages from disk are current`
          : `page cache: data version ${synced} (was ${was}), ${state.store.pages.size} pages from disk kept stale until re-rendered`,
      );
    } else if (changed && !first) {
      console.log(`page cache: data version ${synced}, ${state.store.pages.size} pages kept stale until re-rendered (at most ${MAX_STALE_MS / 60_000} min)`);
    }
    if (changed) {
      for (const fn of state.onLoad) fn(synced);
      void loadShareBounds().catch((e) => console.error("page cache: share bounds:", (e as Error).message));
    } else if (!state.bounds.size && !state.boundsLoading) {
      // A start whose version was read from disk (no change to notice): the bounds are still read once.
      state.boundsLoading = loadShareBounds().finally(() => (state.boundsLoading = null));
      void state.boundsLoading.catch((e) => console.error("page cache: share bounds:", (e as Error).message));
    }
  }
  return state.store.current;
}

/** Wait for one of the BACKGROUND slots the site's own renders share. */
function slot(): Promise<() => void> {
  const release = () => {
    state.slots--;
    state.slotWaiters.shift()?.();
  };
  return new Promise((resolve) => {
    const take = () => {
      state.slots++;
      let done = false;
      resolve(() => {
        if (!done) release();
        done = true;
      });
    };
    if (state.slots < BACKGROUND) take();
    else state.slotWaiters.push(take);
  });
}

/** Queue a stale page for a background re-render. */
function revalidate(key: string) {
  if (!state.store.wantsRevalidation(key) || state.inflight.has(key)) return;
  if (state.queue.add(key)) pump();
}

/** Start queued re-renders while there are free turns and no query waits in lib/db.ts's gate (visitors first). */
function pump() {
  while (state.replaying < BACKGROUND && state.queue.size) {
    if (dbBusy().waiting > 0 || currentPressure() !== "normal") {
      state.pumpTimer ??= setTimeout(() => {
        state.pumpTimer = null;
        pump();
      }, BUSY_RETRY_MS).unref();
      return;
    }
    const key = state.queue.next();
    if (key === undefined) return;
    const page = state.store.peek(key);
    if (!page || !state.store.wantsRevalidation(key) || state.inflight.has(key)) continue;
    state.replaying++;
    void replay(page)
      .catch(() => state.store.failed(key))
      // A request that gave up (its timeout) does not stop the render on the server: this turn ends with that render.
      .then(() => renderDone(key))
      .finally(() => {
        state.replaying--;
        pump();
      });
  }
}

/** Resolves when no render of `key` is under way on this server. */
function renderDone(key: string): Promise<void> {
  return new Promise((resolve) => {
    const waiting = state.inflight.get(key);
    if (waiting) waiting.push(resolve);
    else resolve();
  });
}

/** Ask this server for the page again, as its first visitor asked for it, with the revalidate header. */
function replay(page: Page): Promise<void> {
  const port = process.env.PORT || 3000;
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}${page.url}`, { headers: { ...page.replay, [REVALIDATE_HEADER]: state.secret }, timeout: REPLAY_TIMEOUT_MS }, (res) => {
      res.resume(); // the body is kept by the render itself (or not, when it failed)
      res.on("end", resolve);
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

/** The same cookie proxy.ts sets through Next.js (path /, a year, SameSite=Lax, Secure in production). */
const SECURE_COOKIE = process.env.NODE_ENV === "production" ? "; Secure" : "";
const setCookie = (name: string, value: string) =>
  `${name}=${encodeURIComponent(value)}; Path=/; Expires=${new Date(Date.now() + COOKIE_MAX_AGE * 1000).toUTCString()}; Max-Age=${COOKIE_MAX_AGE}; SameSite=lax${SECURE_COOKIE}`;

const acceptsGzip = (req: IncomingMessage) => /\bgzip\b(?!\s*;\s*q=0(\.0*)?\b)/i.test(header(req, "accept-encoding") ?? "");

function serve(req: IncomingMessage, res: ServerResponse, page: Page, cookies: [string, string][], choices: string, marker: "hit" | "stale" = "hit") {
  res.statusCode = page.status;
  for (const [k, v] of page.headers) res.setHeader(k, v);
  // The kept rendering's headers are the first visitor's; the choices it was made under, as the service worker reads
  // them (proxy.ts `x-ofm-mode`), are this request's: the same rendering, maybe reached by another route (a cookie or
  // the browser's language).
  if (page.headers.some(([k]) => k.toLowerCase() === "x-ofm-mode")) res.setHeader("x-ofm-mode", choices);
  if (cookies.length) res.setHeader("set-cookie", cookies.map(([n, v]) => setCookie(n, v)));
  let body = page.body;
  if (page.gzip && acceptsGzip(req)) res.setHeader("content-encoding", "gzip");
  else if (page.gzip) body = gunzipSync(body);
  res.setHeader("content-length", body.length);
  res.setHeader("x-page-cache", marker);
  if (marker === "stale") {
    // Not for a CDN or a browser to keep past its fresh copy (lib/page-cache-rules.ts staleCacheControl).
    const kept = page.headers.find(([k]) => k.toLowerCase() === "cache-control")?.[1];
    if (kept !== undefined) res.removeHeader("cache-control");
    res.setHeader("cache-control", staleCacheControl(kept));
  }
  res.end(body);
}

/**
 * Let Next.js answer, keeping what it writes when it is a clean 200 for the current data version. Anything else (an
 * error page, a timeout, a client gone mid-render, a newer version meanwhile) leaves whatever copy is there, stale
 * or not: a good page is never replaced by a bad one. `internal`: the site's own re-render; `done` frees its turn.
 */
function render(req: IncomingMessage, res: ServerResponse, key: string, pass: () => void, internal = false, done?: () => void) {
  const synced = state.store.current;
  const errors = queryErrors();
  const url = req.url ?? "/";
  const replay = replayHeaders(req.headers, SITE_HOST);
  const chunks: Buffer[] = [];
  let size = 0;
  const take = (chunk: unknown, encoding?: unknown) => {
    if (chunk === undefined || chunk === null || typeof chunk === "function") return;
    const b = typeof chunk === "string" ? Buffer.from(chunk, typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8") : Buffer.from(chunk as Uint8Array);
    size += b.length;
    if (size <= MAX_PAGE) chunks.push(b);
  };
  // Next.js's compression wraps write/end after this, so these see the bytes as sent (gzip).
  const write = res.write;
  const end = res.end;
  res.write = function (this: ServerResponse, ...args: unknown[]) {
    take(args[0], args[1]);
    return (write as (...a: unknown[]) => boolean).apply(this, args);
  } as typeof res.write;
  // When the asker of the site's own re-render goes away mid-render (a timeout), Next.js may go on rendering and the
  // queries it started still run: the render's turn (`done`) and its inflight entry stay until Next.js ends the
  // response, so the site's renders never pile up past their limit and no second render of the key starts meanwhile.
  // Should Next.js never end it (it may stop a render whose client left), both are freed after ABANDONED_MS
  // (lib/page-store.ts RenderEnd). A visitor's render is over when the visitor leaves, as before.
  const over = new RenderEnd();
  let abandon: NodeJS.Timeout | null = null;
  res.end = function (this: ServerResponse, ...args: unknown[]) {
    take(args[0], args[1]);
    try {
      return (end as (...a: unknown[]) => ServerResponse).apply(this, args);
    } finally {
      const r = over.end();
      if (r) finish(r.finished);
    }
  } as typeof res.end;
  state.inflight.set(key, []);
  const finish = (finished: boolean) => {
    if (abandon) clearTimeout(abandon);
    const waiting = state.inflight.get(key) ?? [];
    state.inflight.delete(key);
    done?.();
    try {
      const had = state.store.peek(key) !== undefined;
      const page = finished ? pageToKeep() : null;
      const outcome = renderOutcome({
        status: res.statusCode,
        cut: !finished,
        queryFailed: queryErrors() !== errors,
        versionChanged: synced === null || state.store.current !== synced,
        keepable: page !== null,
      });
      if (outcome === "keep" && page) state.store.put(key, page);
      else if (outcome === "drop") state.store.drop(key); // a 404 or a redirect now: the next request renders it
      else if (outcome === "retry") state.store.failed(key); // an older copy stays, served; not tried again for a while
      if (internal && outcome !== "keep") {
        const what = outcome === "leave" ? "a newer version came" : !had ? "not kept" : outcome === "retry" ? "the older copy stays" : "the older copy dropped";
        console.log(`page cache: re-render of ${url.slice(0, 120)}: ${finished ? res.statusCode : "cut off"}, ${what}`);
      }
    } finally {
      for (const w of waiting) w();
    }
  };
  /** The page to keep, when the response is one the cache may keep (lib/page-cache-rules.ts keepable). */
  const pageToKeep = (): Page | null => {
    if (size > MAX_PAGE || synced === null) return null;
    const enc = res.getHeader("content-encoding");
    if (enc !== undefined && enc !== "gzip") return null;
    const headers = keepable(res.statusCode, res.getHeaders());
    if (!headers) return null;
    let body = Buffer.concat(chunks);
    let gzip = enc === "gzip";
    const type = String(res.getHeader("content-type") ?? "");
    if (!gzip && body.length > 1024 && /^(text\/|application\/(xml|json))/.test(type)) {
      body = gzipSync(body); // sent uncompressed (the client asked so); kept compressed
      gzip = true;
    }
    if (!replay) return null; // headers too long to keep (lib/page-cache-rules.ts replayHeaders)
    return { at: Date.now(), synced, bytes: pageBytes(body.length, url, headers, replay), status: 200, headers, body, gzip, url, path: url.split("?")[0], replay };
  };
  res.setHeader("x-page-cache", internal ? "revalidate" : "miss");
  res.once("finish", () => {
    try {
      const r = over.finish();
      if (r) finish(r.finished);
    } catch (e) {
      console.error("page cache:", (e as Error).message);
    }
  });
  res.once("close", () => {
    const r = over.close(res.writableFinished);
    if (r) finish(r.finished);
    else if (over.waiting && !internal) {
      // A visitor went away mid-render: as before, those waiting for the same page render it themselves (a visitor's
      // render takes no BACKGROUND turn).
      const a = over.abandon();
      if (a) finish(a.finished);
    } else if (over.waiting) {
      // The site's own re-render lost its asker; Next.js may still be rendering and its queries still run. Its turn
      // and inflight entry stay until Next.js ends the response, or ABANDONED_MS (longer than a query may run or
      // wait in lib/db.ts) if it never does.
      abandon = setTimeout(() => {
        const a = over.abandon();
        if (!a) return;
        console.log(`page cache: render of ${url.slice(0, 120)} not ended ${ABANDONED_MS / 1000} s after its asker left; its turn is freed`);
        finish(a.finished);
      }, ABANDONED_MS);
      abandon.unref();
    }
  });
  pass();
}

/** Answer from the cache, or render and keep; true when this request is handled here. */
function handle(req: IncomingMessage, res: ServerResponse, pass: () => void): boolean {
  if (Date.now() - state.checkedAt > CHECK_MS) void refreshVersion().catch(() => null);
  const internal = isInternal(req);
  if (state.store.current === null) return unconfirmed(req, res, internal);
  const k = keyOf(req, SITE_HOST, SITE_URL);
  if (!k) return false;
  const ip = clientIp(req);
  const trusted = trustedClientIp(req);
  const pressure = currentPressure();
  const dbNow = dbBusy();
  // Stale-if-error under load: keep serving expired cached pages while CPU/RAM pressure is elevated or queries wait.
  const found = state.store.lookup(k.key, { allowExpired: !internal && (pressure !== "normal" || dbNow.waiting > 0) });
  if (found.state === "hit") {
    serve(req, res, found.page, k.cookies, k.choices);
    return true;
  }
  if (found.state === "stale" && !internal) {
    // An older copy: served at once, and a fresh one is rendered in the background (skipped under shed pressure).
    serve(req, res, found.page, k.cookies, k.choices, "stale");
    if (pressure !== "shed") revalidate(k.key);
    return true;
  }
  if (internal) {
    // The site's own re-render (lib/warm.ts, or `replay` above): no gate, no throttle, one of the BACKGROUND turns.
    const waiting = state.inflight.get(k.key);
    if (waiting) {
      waiting.push(() => notRendered(res)); // someone else renders it: theirs is kept (or not)
      return true;
    }
    void slot().then((release) => {
      if (state.inflight.has(k.key) || res.destroyed) {
        release(); // someone else renders it meanwhile, or the asker went away
        notRendered(res);
        return;
      }
      const now = state.store.peek(k.key);
      if (now && state.store.freshness(now) === "fresh") {
        release(); // rendered fresh while this waited for its turn: no second render
        serve(req, res, now, k.cookies, k.choices);
        return;
      }
      render(req, res, k.key, pass, true, release);
    });
    return true;
  }
  // While the database is busy, uncached pages that are cheap to refuse get a 503 + Retry-After:
  // - crawlers that say so (a page not in the cache costs queries; a crawl of hundreds of pages queued
  //   behind people's requests was how the site went down, 12 Nov 2026);
  // - full-page loads of filtered URLs (a query string other than format/cur/ce): the same day a
  //   distributed crawler with browser user agents (~300 addresses, ~7 pages a second) walked the
  //   archetype pages' list-over-time cell links (?month=&card=&board=…), thousands of uncached
  //   combinations. People reach those views by navigating inside the site (an RSC request, not
  //   refused); a shared filtered link opened at a busy moment opens without its filters (below).
  // A full-page load of a filtered URL that does not come from this site (a scraper walking filter links
  // through ~1,200 rotating addresses, 12 Nov 2026; or a shared link) keeps only the cheap, bounded
  // parameters its page reads (lib/share-links.ts: the range, platform, top 8, a few known cards…),
  // checked and written one way; anything else (the archetype pages' list-over-time cell links,
  // ?month=&card=&board=…) is dropped by one redirect to a page that is usually in the cache, and the
  // page says so with the link as it came (components/site/FiltersRemoved.tsx, from the fragment). A
  // kept link not in the cache renders within a token bucket per address and one for everyone; past it,
  // or while the database is busy, it too opens without its filters. Filtered views stay a click away
  // (navigation inside the site is an RSC request; the site's own GET forms are same-origin).
  // In-site client navigations (`rsc: 1`) from verified browsers (`ofm_s` cookie) get the `site` budget;
  // cookie-less `rsc: 1` requests and full-page filtered loads (including spoofed `Sec-Fetch-Site: same-origin`)
  // go through the bounded shared-link gate (lib/page-cache-rules.ts gateFiltered), which strips non-shareable
  // params and 302-redirects to the cached unfiltered page once busy or under elevated/shed CPU/RAM pressure.
  const url = req.url ?? "/";
  const db = dbNow;
  const browser = hasBrowserToken(req);
  const effectiveReserve = pressure === "normal" ? FILTERED_RESERVE : FILTERED_RESERVE + 1;
  const filteredBusy = pressure === "shed" || reserveFull(db, effectiveReserve);
  const gate = gateFiltered(req, url, ip, {
    busy: filteredBusy,
    share: (u) => shareCheck(u, k.format, k.ce, state.bounds.get(k.format) ?? null),
    throttle: state.throttle,
    base: SITE_URL,
    trusted,
    browser,
    pressure,
  });
  if (gate?.status === 302) {
    res.statusCode = 302;
    res.setHeader("location", gate.location);
    res.setHeader("cache-control", "no-store");
    res.end();
    return true;
  }
  const unfilteredHref = filteredQuery(url) ? unfilteredUrl(url) : null;
  if (gate?.status === 429) return refuse(req, res, 429, String(gate.retryAfter), "Too many requests; please retry in a moment.\n", unfilteredHref);
  if (gate?.status === 400) return refuse(req, res, 400, null, "Bad request.\n");
  const busy = db.waiting > 0 || pressure === "shed";
  if (busy && (BOT.test(header(req, "user-agent") ?? "bot") || (header(req, "rsc") !== "1" && filteredQuery(url)))) {
    // A link preview fetches a page's share image once and keeps what it got: the site's own image, kept, rather than a 503.
    if (isShareImagePath(new URL(url, "http://localhost").pathname) && shareImageFallback(req, res, k.key, k.choices)) return true;
    return refuse(req, res, 503, "300", "Busy; please retry later.\n", unfilteredHref);
  }
  // Filtered views (navigation inside the site included) never take the database's last FILTERED_RESERVE
  // connections (tightened further under elevated/shed CPU/RAM pressure): those stay for the unfiltered pages,
  // which are cached and shared by everyone.
  if (filteredQuery(url) && filteredBusy) return refuse(req, res, 503, "30", "Busy; please retry in a moment.\n", unfilteredHref);
  // Cookie-less cold misses on long-tail routes (/cards/*, /decks/*, /events/*) are bounded globally so a
  // 302-following botnet cannot churn cold pages or evict hot routes.
  if (!allowLongTailMiss(url, { browser, pressure, busy: db.waiting > 0, throttle: state.throttle })) {
    return refuse(req, res, 503, "30", "Busy; please retry in a moment.\n");
  }
  const waiting = state.inflight.get(k.key);
  if (waiting) {
    // The same page is being rendered: answer with it when it is done (or render it anew).
    waiting.push(() => {
      const page = state.store.peek(k.key);
      if (page && state.store.freshness(page) === "fresh") serve(req, res, page, k.cookies, k.choices);
      else pass();
    });
    return true;
  }
  render(req, res, k.key, pass);
  return true;
}

/**
 * Before the database has answered once: a page read from disk is served, as stale (its version is not confirmed:
 * a short Cache-Control, no re-render), and anything else goes to Next.js and is not kept. False: not handled here.
 */
function unconfirmed(req: IncomingMessage, res: ServerResponse, internal: boolean): boolean {
  if (internal || !state.store.pages.size) return false;
  const k = keyOf(req, SITE_HOST, SITE_URL);
  if (!k) return false;
  const found = state.store.lookup(k.key);
  if (found.state === "miss") return false;
  serve(req, res, found.page, k.cookies, k.choices, "stale");
  return true;
}

/** The answer to the site's own re-render request when another request renders the page meanwhile. */
function notRendered(res: ServerResponse) {
  if (!res.destroyed && !res.headersSent) {
    res.statusCode = 204;
    res.setHeader("cache-control", "no-store");
    res.end();
  }
}

/** Whether a request is this server asking itself for a fresh render (a background re-render or the warm-up). */
function isInternal(req: IncomingMessage): boolean {
  const v = header(req, REVALIDATE_HEADER);
  if (v === null) return false;
  delete req.headers[REVALIDATE_HEADER]; // not for Next.js, nor part of the key
  return LOOPBACK.has(req.socket?.remoteAddress ?? "") && sameSecret(v, state.secret);
}

/** The site-wide share image, when the cache has it, as a stale answer (a short Cache-Control); false otherwise. */
function shareImageFallback(req: IncomingMessage, res: ServerResponse, key: string, choices: string): boolean {
  const page = siteImageKeys(key)
    .map((k) => state.store.peek(k))
    .find((p) => p?.status === 200);
  if (!page) return false;
  serve(req, res, page, [], choices, "stale");
  return true;
}

/** A refusal, never cached: self-contained HTML for human browsers (lib/busy-page.ts), plain text otherwise. */
function refuse(req: IncomingMessage, res: ServerResponse, status: number, retryAfter: string | null, text: string, unfilteredHref: string | null = null): true {
  res.statusCode = status;
  if (retryAfter) res.setHeader("retry-after", retryAfter);
  const { contentType, body } = status === 503 || status === 429 ? busyBody(req, { status, text, retryAfterSec: retryAfter ? Number(retryAfter) : undefined, unfilteredHref }) : { contentType: "text/plain; charset=utf-8", body: text };
  res.setHeader("content-type", contentType);
  res.setHeader("cache-control", "no-store");
  res.end(body);
  return true;
}

/** This build's id (.next/BUILD_ID next to the server), or null. */
function buildId(): string | null {
  try {
    return fs.readFileSync(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/**
 * Read the pages kept on disk (PAGE_CACHE_DIR) into the store, at start, before the server answers (synchronous:
 * at most PAGE_CACHE_MB of files). They are stale until the database confirms their version (`refreshVersion`).
 */
function openDisk() {
  if (!DISK_DIR) return;
  const build = buildId();
  if (!build) {
    console.log("page cache: no .next/BUILD_ID, pages are kept in memory only");
    return;
  }
  const t0 = Date.now();
  const disk = new PageDisk({ dir: DISK_DIR, maxBytes: MAX_BYTES, build });
  if (!disk.open()) return;
  try {
    const loaded = disk.load();
    state.disk = disk;
    state.store.restore(loaded.pages, loaded.superseded);
    // No version file but pages: an unknown version, never taken as current (firstVersion: stale, or dropped after an edit).
    state.diskVersion = loaded.current ?? (loaded.pages.length ? "" : null);
    const { pages, bytes } = state.store.stats();
    const current = loaded.current === null ? 0 : [...state.store.pages.values()].filter((p) => p.synced === loaded.current).length;
    console.log(
      `page cache: ${pages} pages read from ${DISK_DIR} in ${Date.now() - t0} ms (${current} of ${loaded.current ?? "no known version"}, stale until the database confirms it), ${(bytes / 1048576).toFixed(1)} MB; ${loaded.dropped} files deleted`,
    );
  } catch (e) {
    console.error("page cache: reading the pages on disk:", (e as Error).message);
  }
}

/**
 * Put the cache in front of Next.js's request handler (every HTTP server in this process; the
 * standalone server has one). Called once at start by instrumentation.ts.
 */
export function installPageCache() {
  // Not in `next dev`, where the code changes under the pages.
  if (process.env.PAGE_CACHE === "0" || process.env.NODE_ENV !== "production" || state.installed) return;
  state.installed = true;
  openDisk();
  void refreshVersion().catch(() => null);
  const emit = http.Server.prototype.emit as (this: http.Server, ...a: unknown[]) => boolean;
  http.Server.prototype.emit = function (this: http.Server, ...args: unknown[]) {
    if (args[0] === "request") {
      const [, req, res] = args as [string, IncomingMessage, ServerResponse];
      try {
        if (handle(req, res, () => emit.apply(this, args))) return true;
      } catch (e) {
        console.error("page cache:", (e as Error).message);
      }
    }
    return emit.apply(this, args);
  } as typeof http.Server.prototype.emit;
}
