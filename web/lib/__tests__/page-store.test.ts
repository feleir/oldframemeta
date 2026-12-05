// The page cache's store (lib/page-store.ts): stale-while-revalidate across data versions, what a lookup serves,
// the stale limit, eviction order and what a re-render may replace.
import assert from "node:assert/strict";
import { test } from "node:test";
import { evictKeys, freshness, PageStore, RenderEnd, renderOutcome, RevalidateQueue, type RenderResult, type StoredPage } from "../page-store";

const MIN = 60_000;
const HOUR = 60 * MIN;
const OPTS = { maxBytes: 1000, maxEntries: 10, ttlMs: 6 * HOUR, maxStaleMs: 30 * MIN, retryMs: MIN };

function store(o: Partial<typeof OPTS & { isPinned?: (key: string) => boolean; onDrop?: (key: string) => void }> = {}) {
  const clock = { t: 1_000_000 };
  const s = new PageStore<StoredPage & { body: string }>({ ...OPTS, ...o, now: () => clock.t });
  const put = (key: string, body = key, bytes = 10) => s.put(key, { at: clock.t, synced: s.current ?? "?", bytes, body });
  return { s, clock, put };
}

test("freshness: current and young is fresh; superseded or past the TTL is stale, for at most maxStaleMs", () => {
  const sup = new Map([["v1", 1000]]);
  const o = { ttlMs: 100, maxStaleMs: 50 };
  assert.equal(freshness({ at: 0, synced: "v2", bytes: 1 }, "v2", sup, 99, o), "fresh");
  assert.equal(freshness({ at: 0, synced: "v2", bytes: 1 }, "v2", sup, 100, o), "stale"); // the TTL
  assert.equal(freshness({ at: 0, synced: "v2", bytes: 1 }, "v2", sup, 149, o), "stale");
  assert.equal(freshness({ at: 0, synced: "v2", bytes: 1 }, "v2", sup, 150, o), "expired");
  assert.equal(freshness({ at: 990, synced: "v1", bytes: 1 }, "v2", sup, 1000, o), "stale"); // superseded at 1000
  assert.equal(freshness({ at: 990, synced: "v1", bytes: 1 }, "v2", sup, 1049, o), "stale");
  assert.equal(freshness({ at: 990, synced: "v1", bytes: 1 }, "v2", sup, 1050, o), "expired");
  assert.equal(freshness({ at: 990, synced: "v0", bytes: 1 }, "v2", sup, 1000, o), "expired"); // a version it never saw
});

test("a new version keeps the old pages: served stale, then the fresh copy replaces them", () => {
  const { s, clock, put } = store();
  s.setVersion("v1");
  put("/");
  assert.equal(s.lookup("/").state, "hit");
  assert.equal(s.setVersion("v1"), false);
  assert.equal(s.setVersion("v2"), true);
  const stale = s.lookup("/");
  assert.equal(stale.state, "stale");
  assert.equal(stale.state === "stale" && stale.page.body, "/");
  assert.equal(s.wantsRevalidation("/"), true);
  clock.t += 5_000;
  s.put("/", { at: clock.t, synced: "v2", bytes: 10, body: "new" });
  const hit = s.lookup("/");
  assert.equal(hit.state === "hit" && hit.page.body, "new");
  assert.equal(s.wantsRevalidation("/"), false);
  assert.equal(s.lookup("/other").state, "miss");
});

test("an old copy is served for at most maxStaleMs after the version change, then rendered on demand", () => {
  const { s, clock, put } = store();
  s.setVersion("v1");
  put("/a");
  clock.t += 2 * HOUR; // older than the stale limit, but fresh until the change
  assert.equal(s.lookup("/a").state, "hit");
  s.setVersion("v2");
  clock.t += 29 * MIN;
  assert.equal(s.lookup("/a").state, "stale");
  clock.t += 1 * MIN;
  assert.equal(s.lookup("/a").state, "miss");
  assert.equal(s.pages.size, 0, "an expired page is dropped");
  assert.equal(s.bytes, 0);
});

test("several versions in a row: each page is stale from when its own version was replaced", () => {
  const { s, clock, put } = store();
  s.setVersion("v1");
  put("/a");
  clock.t += 20 * MIN;
  s.setVersion("v2"); // /a stale from here
  put("/b");
  clock.t += 20 * MIN;
  s.setVersion("v3"); // /b stale from here
  assert.equal(s.lookup("/a").state, "stale");
  clock.t += 10 * MIN; // 30 min after v2, 10 after v3
  assert.equal(s.lookup("/a").state, "miss");
  assert.equal(s.lookup("/b").state, "stale");
  s.setVersion("v4");
  assert.deepEqual([...s.superseded.keys()], ["v2"], "versions no page belongs to are forgotten at the next change");
});

test("a page older than the TTL is stale (served while it is re-rendered), not dropped", () => {
  const { s, clock, put } = store();
  s.setVersion("v1");
  put("/");
  clock.t += 6 * HOUR;
  assert.equal(s.lookup("/").state, "stale");
  clock.t += 30 * MIN;
  assert.equal(s.lookup("/").state, "miss");
});

test("a failed re-render keeps the stale copy and is not tried again before retryMs", () => {
  const { s, clock, put } = store();
  s.setVersion("v1");
  put("/");
  s.setVersion("v2");
  s.failed("/");
  assert.equal(s.wantsRevalidation("/"), false);
  const still = s.lookup("/");
  assert.equal(still.state === "stale" && still.page.body, "/", "still served");
  clock.t += MIN;
  assert.equal(s.wantsRevalidation("/"), true);
  s.failed("/nothing"); // no copy: nothing to keep
  assert.equal(s.pages.has("/nothing"), false);
});

test("renderOutcome: only a clean 200 replaces; errors keep the old copy; a clean 404 or redirect drops it", () => {
  const ok: RenderResult = { status: 200, cut: false, queryFailed: false, versionChanged: false, keepable: true };
  assert.equal(renderOutcome(ok), "keep");
  assert.equal(renderOutcome({ ...ok, status: 500, keepable: false }), "retry");
  assert.equal(renderOutcome({ ...ok, status: 503, keepable: false }), "retry");
  assert.equal(renderOutcome({ ...ok, status: 504, keepable: false }), "retry");
  assert.equal(renderOutcome({ ...ok, status: 429, keepable: false }), "retry");
  assert.equal(renderOutcome({ ...ok, cut: true }), "retry", "a timeout or a client gone mid-render");
  assert.equal(renderOutcome({ ...ok, queryFailed: true }), "retry", "a 200 rendered while a query failed (the error page)");
  assert.equal(renderOutcome({ ...ok, status: 404, keepable: false, queryFailed: true }), "retry", "a 404 because a query failed is no answer");
  assert.equal(renderOutcome({ ...ok, status: 404, keepable: false }), "drop");
  assert.equal(renderOutcome({ ...ok, status: 308, keepable: false }), "drop");
  assert.equal(renderOutcome({ ...ok, keepable: false }), "drop", "a 200 the cache may not keep (another cookie, too big)");
  assert.equal(renderOutcome({ ...ok, versionChanged: true }), "leave");
});

test("evictKeys: expired first, then stale, then fresh, least recently used first, until within both bounds", () => {
  const e = (freshness: "fresh" | "stale" | "expired", bytes = 10) => ({ bytes, freshness });
  const entries: [string, ReturnType<typeof e>][] = [
    ["f1", e("fresh")],
    ["s1", e("stale")],
    ["x1", e("expired")],
    ["f2", e("fresh")],
    ["s2", e("stale")],
  ];
  assert.deepEqual(evictKeys(entries, 50, 5, { maxBytes: 100, maxEntries: 10 }), ["x1"], "expired pages go even when there is room");
  assert.deepEqual(evictKeys(entries, 50, 5, { maxBytes: 30, maxEntries: 10 }), ["x1", "s1"]);
  assert.deepEqual(evictKeys(entries, 50, 5, { maxBytes: 20, maxEntries: 10 }), ["x1", "s1", "s2"]);
  assert.deepEqual(evictKeys(entries, 50, 5, { maxBytes: 10, maxEntries: 10 }), ["x1", "s1", "s2", "f1"]);
  assert.deepEqual(evictKeys(entries, 50, 5, { maxBytes: 100, maxEntries: 3 }), ["x1", "s1"], "the entry bound");
});

test("the store stays within its bounds, stale pages out before fresh ones", () => {
  const { s, clock, put } = store({ maxBytes: 50, maxEntries: 4 });
  s.setVersion("v1");
  for (const k of ["/a", "/b", "/c"]) put(k);
  s.setVersion("v2");
  clock.t += 1;
  put("/d");
  put("/e"); // 5 pages > 4: the least recently used stale one goes, not a fresh one
  assert.deepEqual([...s.pages.keys()], ["/b", "/c", "/d", "/e"]);
  assert.equal(s.lookup("/b").state, "stale"); // /b is now the most recently used stale page
  put("/f", "/f", 30); // 70 bytes > 50: /c, then /b
  assert.deepEqual([...s.pages.keys()].sort(), ["/d", "/e", "/f"]);
  assert.equal(s.bytes, 50);
  put("/g", "/g", 45); // only fresh pages left: least recently used first
  assert.deepEqual([...s.pages.keys()], ["/g"]);
  assert.equal(s.bytes, 45);
  assert.deepEqual(s.stats(), { pages: 1, bytes: 45, stale: 0 });
});

test("RevalidateQueue: each key once, FIFO, bounded", () => {
  const q = new RevalidateQueue(3);
  assert.equal(q.add("a"), true);
  assert.equal(q.add("b"), true);
  assert.equal(q.add("a"), true, "already queued");
  assert.equal(q.size, 2);
  assert.equal(q.add("c"), true);
  assert.equal(q.add("d"), false, "full");
  assert.deepEqual([q.next(), q.next(), q.next(), q.next()], ["a", "b", "c", undefined]);
});

test("RenderEnd: a render is over when its response is sent, or once Next.js ends it after the asker left", () => {
  const sent = new RenderEnd();
  assert.equal(sent.end(), null);
  assert.deepEqual(sent.finish(), { finished: true });
  assert.equal(sent.close(true), null, "the close after a sent response changes nothing");

  const left = new RenderEnd();
  assert.equal(left.close(false), null, "the asker went away: Next.js is still rendering, its turn is not freed");
  assert.equal(left.waiting, true);
  assert.deepEqual(left.end(), { finished: false }, "over (cut) only when Next.js ends the response");
  assert.equal(left.waiting, false);
  assert.equal(left.finish(), null, "once");

  const endedThenClosed = new RenderEnd();
  assert.equal(endedThenClosed.end(), null);
  assert.deepEqual(endedThenClosed.close(false), { finished: false }, "ended but never flushed");

  const never = new RenderEnd();
  never.close(false);
  assert.deepEqual(never.abandon(), { finished: false }, "Next.js never ends it: freed after the caller's timer");
  assert.equal(never.end(), null);
});

test("restore: pages read from disk at start, with the version that was current and the old versions' times", () => {
  const clock = { t: 1_000_000_000 };
  const drops: string[] = [];
  const puts: string[] = [];
  const s = new PageStore<StoredPage & { body: string }>({ ...OPTS, now: () => clock.t, onDrop: (k) => drops.push(k), onPut: (k) => puts.push(k) });
  const at = clock.t;
  s.restore(
    [
      ["/v1", { at, synced: "v1", bytes: 10, body: "/v1" }],
      ["/v0", { at, synced: "v0", bytes: 10, body: "/v0" }], // replaced 10 minutes ago (versions.json)
      ["/other", { at, synced: "v-1", bytes: 10, body: "/other" }], // no time known: stale from now
      ["/expired", { at: at - 7 * HOUR, synced: "v1", bytes: 10, body: "/expired" }],
    ],
    [["v0", at - 10 * MIN]],
  );
  assert.equal(s.current, null);
  assert.deepEqual(puts, []); // nothing written back
  assert.deepEqual(drops, ["/expired"]); // its file too
  // No version is current until the database confirms one: even v1's page is only stale.
  assert.equal(s.lookup("/v1").state, "stale");
  assert.equal(s.setVersion("v1"), true);
  assert.equal(s.lookup("/v1").state, "hit");
  assert.equal(s.lookup("/v0").state, "stale");
  assert.equal(s.lookup("/other").state, "stale");
  clock.t += 21 * MIN;
  assert.equal(s.lookup("/v0").state, "miss");
  assert.equal(s.lookup("/other").state, "stale");
  // A put writes (onPut); replacing a page is not a drop of its file.
  s.put("/v1", { at: clock.t, synced: "v1", bytes: 10, body: "new" });
  assert.deepEqual(puts, ["/v1"]);
  assert.ok(!drops.includes("/v1"));
});

test("evictKeys: expired first, then non-pinned stale/fresh, then pinned stale/fresh (LRU within each tier)", () => {
  const e = (freshness: "fresh" | "stale" | "expired", pinned?: boolean, bytes = 10) => ({ bytes, freshness, ...(pinned !== undefined ? { pinned } : {}) });
  const entries: [string, { bytes: number; freshness: "fresh" | "stale" | "expired"; pinned?: boolean }][] = [
    ["pf1", e("fresh", true)],
    ["ps1", e("stale", true)],
    ["f1", e("fresh", false)],
    ["s1", e("stale")], // omitted pinned defaults to false
    ["px1", e("expired", true)],
    ["f2", e("fresh", false)],
    ["ps2", e("stale", true)],
    ["pf2", e("fresh", true)],
    ["x1", e("expired", false)],
  ];
  // 9 entries (90 bytes); 2 expired always go first -> 7 entries (70 bytes) remain.
  assert.deepEqual(evictKeys(entries, 90, 9, { maxBytes: 100, maxEntries: 10 }), ["px1", "x1"]);
  assert.deepEqual(evictKeys(entries, 90, 9, { maxBytes: 60, maxEntries: 10 }), ["px1", "x1", "s1"]);
  assert.deepEqual(evictKeys(entries, 90, 9, { maxBytes: 40, maxEntries: 10 }), ["px1", "x1", "s1", "f1", "f2"]);
  assert.deepEqual(evictKeys(entries, 90, 9, { maxBytes: 30, maxEntries: 10 }), ["px1", "x1", "s1", "f1", "f2", "ps1"]);
  assert.deepEqual(evictKeys(entries, 90, 9, { maxBytes: 20, maxEntries: 10 }), ["px1", "x1", "s1", "f1", "f2", "ps1", "ps2"]);
  assert.deepEqual(evictKeys(entries, 90, 9, { maxBytes: 10, maxEntries: 10 }), ["px1", "x1", "s1", "f1", "f2", "ps1", "ps2", "pf1"]);
});

test("PageStore with isPinned: non-pinned fresh pages are evicted before pinned stale or fresh pages", () => {
  const pinned = new Set(["/", "/archetypes"]);
  const { s, clock, put } = store({ maxBytes: 100, maxEntries: 3, isPinned: (k) => pinned.has(k) });
  s.setVersion("v1");
  put("/"); // pinned -> will become stale on v2
  s.setVersion("v2");
  clock.t += 1;
  put("/archetypes"); // pinned fresh
  put("/decks?from=2025-01"); // non-pinned fresh
  put("/decks?from=2025-02"); // 4 > 3: non-pinned fresh evicted, pinned stale "/" survives
  assert.deepEqual([...s.pages.keys()], ["/", "/archetypes", "/decks?from=2025-02"]);
  put("/decks?from=2025-03", "big", 10);
  assert.deepEqual([...s.pages.keys()], ["/", "/archetypes", "/decks?from=2025-03"]);
  // Pinned pages alone exceeding maxBytes: pinned stale goes before pinned fresh, LRU within each tier.
  const { s: s2, clock: c2, put: put2 } = store({ maxBytes: 20, maxEntries: 10, isPinned: (k) => k.startsWith("/pin") });
  s2.setVersion("v1");
  put2("/pin-stale", "a", 10);
  s2.setVersion("v2");
  c2.t += 1;
  put2("/pin-fresh-1", "b", 10);
  put2("/pin-fresh-2", "c", 10); // 30 > 20: pinned stale goes first
  assert.deepEqual([...s2.pages.keys()], ["/pin-fresh-1", "/pin-fresh-2"]);
  put2("/pin-fresh-3", "d", 10); // 30 > 20: LRU pinned fresh goes next
  assert.deepEqual([...s2.pages.keys()], ["/pin-fresh-2", "/pin-fresh-3"]);
});

test("lookup with allowExpired serves expired pages as stale without dropping them and touches LRU", () => {
  const drops: string[] = [];
  const { s, clock, put } = store({ onDrop: (k) => drops.push(k) });
  s.setVersion("v1");
  put("/a");
  put("/b");
  s.setVersion("v2");
  clock.t += 30 * MIN; // both /a and /b are now expired
  const hit = s.lookup("/a", { allowExpired: true });
  assert.equal(hit.state, "stale");
  assert.equal(hit.state === "stale" && hit.page.body, "/a");
  assert.deepEqual(drops, [], "allowExpired must not drop the page");
  assert.equal(s.pages.size, 2);
  assert.equal(s.bytes, 20);
  assert.deepEqual([...s.pages.keys()], ["/b", "/a"], "lookup touched /a as most recently used");
  // Default lookup still drops expired pages and returns miss.
  assert.equal(s.lookup("/a").state, "miss");
  assert.deepEqual(drops, ["/a"]);
  assert.equal(s.pages.size, 1);
  assert.equal(s.bytes, 10);
});

test("evict with keepExpired treats expired pages like stale instead of dropping them unconditionally", () => {
  const drops: string[] = [];
  const { s, clock, put } = store({ maxBytes: 100, maxEntries: 3, isPinned: (k) => k === "/pin", onDrop: (k) => drops.push(k) });
  s.setVersion("v1");
  put("/pin");
  put("/old");
  s.setVersion("v2");
  clock.t += 30 * MIN; // /pin and /old are now expired
  put("/fresh"); // put() does not run evict because 3 <= maxEntries and 30 <= maxBytes
  s.evict({ keepExpired: true });
  assert.deepEqual(drops, [], "within bounds: expired pages stay when keepExpired is true");
  assert.equal(s.pages.size, 3);
  // Over bounds with keepExpired: non-pinned expired (/old) evicted first; pinned expired (/pin) survives ahead of non-pinned fresh.
  s.pages.set("/extra", { at: clock.t, synced: "v2", bytes: 10, body: "/extra" });
  s.bytes += 10;
  s.evict({ keepExpired: true });
  assert.deepEqual(drops, ["/old"]);
  assert.deepEqual([...s.pages.keys()], ["/pin", "/fresh", "/extra"]);
  // Default evict() still drops expired pages even when pinned and within bounds.
  s.evict();
  assert.deepEqual(drops, ["/old", "/pin"]);
  assert.deepEqual([...s.pages.keys()], ["/fresh", "/extra"]);
});
