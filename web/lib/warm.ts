// Warm-up: after the server starts and after each new data version (a data load, or a live admin edit), request the
// most visited pages once, so the page cache (lib/page-cache.ts) and the query cache hold fresh copies of them when
// visitors and crawlers arrive. In order: the home page and the sections of both formats (Premodern in EUR and USD,
// Old School as its links and its cookie give them), the Budget presets (the picker's links), then the most played
// archetype pages of each format at default filters (in EUR).
// Each request carries the page cache's revalidate header (page-cache.ts revalidateHeader): a fresh page is a hit and
// costs nothing; a stale one (kept from the previous version and served to visitors meanwhile) or a missing one is
// rendered anew and kept, and a failed render leaves the stale copy in place. So after a version change the most
// visited pages are replaced first; any other page is re-rendered in the background when someone asks for it.
// After a plain restart with the pages kept on disk (lib/page-disk.ts), those still fresh are hits, so the pass
// renders only what is missing or stale (after a deploy: every page, as the cache starts empty).
// One request at a time, with a pause after each render at least as long as the render took, so it never holds more
// than about half a core. Its renders also take one of the page cache's PAGE_CACHE_REVALIDATE turns (default 2),
// shared with the background re-renders: the site never renders more than that many pages for itself at once. Like
// those, it asks nothing while queries wait for their turn in lib/db.ts's gate (visitors first). The links it reads
// (the Budget presets, the Archetypes index) come from a real 200 body: when another render of that page is under way
// it waits for it, then asks as a visitor would.
// PAGE_WARM=0 turns it off (it is off whenever the page cache is); PAGE_WARM_PAUSE_MS sets the
// shortest pause (default 250 ms).
import http from "node:http";
import { gunzipSync } from "node:zlib";
import { dbBusy } from "./db";
import { currentPressure } from "./load-shed";
import { onDataLoad, pageCacheStats, refreshVersion, revalidateHeader } from "./page-cache";
import { processSingleton } from "./process-singleton";
import { FORMAT_COOKIE } from "./request-mode";
import { inFormat } from "./routes";
import { archetypeSlugs } from "./warm-plan";

const PAUSE_MS = Number(process.env.PAGE_WARM_PAUSE_MS) || 250;
const BUSY_WAIT_MS = 2_000; // queries waiting in lib/db.ts's gate: look again this much later
const FIRST_MS = 5_000; // after the start, let the server begin listening
const CHECK_MS = 60_000; // how often to look for a new data load when no request does
const REWARM_MS = 6 * 3600_000; // pages expire after 6 hours (page-cache.ts): warm them again
/** How many archetype pages to warm per format, most played first. */
const WARM_ARCHETYPES = { premodern: 20, oldschool: 10 };
export const SECTIONS = {
  premodern: ["/", "/archetypes", "/cards", "/events", "/rogue", "/trends", "/budget", "/opengraph-image"],
  oldschool: ["/", "/archetypes", "/cards", "/events", "/rogue", "/trends", "/xpoints", "/opengraph-image"],
};

export interface WarmReq {
  path: string;
  cookie?: string;
  lang?: string;
}

/** The section and share-image requests warmed on every pass, most visited first. */
export function sectionRequests(): WarmReq[] {
  const usd = { lang: "en-US" }; // what a US visitor gets without a cookie
  const os = { cookie: `${FORMAT_COOKIE}=oldschool` }; // an Old School visitor following the header links
  const out: WarmReq[] = [];
  for (const p of SECTIONS.premodern) out.push({ path: p }, { path: p, ...usd });
  for (const p of SECTIONS.oldschool) out.push({ path: inFormat(p, "oldschool") }, { path: p, ...os });
  return out;
}

const state = processSingleton("warm", () => ({ started: false, running: false, wanted: null as string | null, lastPass: 0 }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms).unref());

/** Wait while queries wait in lib/db.ts or CPU/RAM pressure is elevated/shed (visitors first). */
async function untilQuiet() {
  while (dbBusy().waiting > 0 || currentPressure() !== "normal") await sleep(BUSY_WAIT_MS);
}

/** A page's body to read links from: a real 200 (a 204 means another render of it is under way: wait for it). */
async function pageBody(r: WarmReq): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const res = await get(r);
    if (res.status === 200) return res.body.toString("utf8");
    if (res.status !== 204) break;
    await sleep(1_000);
  }
  const res = await get(r, false); // as a visitor would ask: the cache's copy, stale or not, or a render
  return res.status === 200 ? res.body.toString("utf8") : "";
}

async function get(r: WarmReq, revalidating = true): Promise<{ status: number; body: Buffer; hit: boolean }> {
  await untilQuiet();
  const port = process.env.PORT || 3000;
  const [revalidate, secret] = revalidateHeader();
  const headers: Record<string, string> = {
    "user-agent": "oldframemeta-warmup",
    "accept-encoding": "gzip",
    "accept-language": r.lang ?? "en",
    // The site asking itself: filtered links (the Budget presets) render instead of the redirect that
    // filtered URLs from other sites get (lib/page-cache.ts).
    "sec-fetch-site": "same-origin",
  };
  if (r.cookie) headers.cookie = r.cookie;
  if (revalidating) headers[revalidate] = secret; // render it anew unless it is fresh (lib/page-cache.ts)
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}${r.path}`, { headers, timeout: 5 * 60_000 } /* as long as page-cache.ts waits for its own re-renders */, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const body = res.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw;
        // 204: another request was rendering the page meanwhile (theirs is kept); no render of ours.
        resolve({ status: res.statusCode ?? 0, body, hit: res.headers["x-page-cache"] === "hit" || res.statusCode === 204 });
      });
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

/** The pages to warm, most visited first. */
async function plan(): Promise<WarmReq[]> {
  const usd = { lang: "en-US" }; // what a US visitor gets without a cookie
  const out: WarmReq[] = sectionRequests();
  // The Budget picker's links (they carry the default range, so they are read from the page).
  for (const who of [{}, usd]) {
    const page = await pageBody({ path: "/budget", ...who });
    const links = new Set([...page.matchAll(/href="(\/budget\?[^"]*budget=[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, "&")));
    for (const p of links) out.push({ path: p, ...who });
  }
  // The most played archetypes of each format at default filters, in EUR (the slowest pages to render; the
  // Archetypes index lists them by share, so its first links are the ones to warm). Rendering them also fills the
  // query cache that a click from inside the site (a client navigation, cached apart) then reads.
  for (const [fmt, n] of [["premodern", WARM_ARCHETYPES.premodern], ["oldschool", WARM_ARCHETYPES.oldschool]] as const) {
    const index = await pageBody({ path: inFormat("/archetypes", fmt) });
    for (const slug of archetypeSlugs(index).slice(0, n)) out.push({ path: inFormat(`/archetypes/${slug}`, fmt) });
  }
  return out;
}

async function pass(synced: string) {
  const t0 = Date.now();
  let rendered = 0;
  let failed = 0;
  const reqs = await plan().catch((e) => {
    console.error("warm-up:", (e as Error).message);
    return [] as WarmReq[];
  });
  for (const r of reqs) {
    if (state.wanted !== synced) return; // a newer data load: its own pass takes over
    const t = Date.now();
    try {
      const res = await get(r);
      if (res.status !== 200 && res.status !== 204) failed++;
      if (!res.hit) {
        rendered++;
        await sleep(Math.max(PAUSE_MS, Date.now() - t));
      }
    } catch {
      failed++;
      await sleep(PAUSE_MS * 4);
    }
  }
  const { pages, bytes, stale } = pageCacheStats();
  console.log(
    `warm-up: ${reqs.length} pages (${rendered} rendered, ${failed} failed) in ${Math.round((Date.now() - t0) / 1000)} s; page cache ${pages} pages (${stale} stale), ${(bytes / 1048576).toFixed(1)} MB`,
  );
}

async function run() {
  if (state.running) return;
  state.running = true;
  try {
    while (state.wanted) {
      const synced = state.wanted;
      await pass(synced);
      state.lastPass = Date.now();
      if (state.wanted === synced) state.wanted = null;
    }
  } finally {
    state.running = false;
  }
}

function want(synced: string) {
  state.wanted = synced;
  void run();
}

/** Start the warm-up loop (instrumentation.ts), once per server. */
export function startWarmup() {
  if (process.env.PAGE_WARM === "0" || process.env.PAGE_CACHE === "0" || process.env.NODE_ENV !== "production" || state.started) return;
  state.started = true;
  let ready = false; // not before the server listens
  onDataLoad((synced) => ready && want(synced));
  const tick = async () => {
    ready = true;
    const synced = await refreshVersion().catch(() => null);
    // The first answer from Postgres, a missed data load, or pages about to expire.
    if (synced && !state.running && (state.lastPass === 0 || Date.now() - state.lastPass > REWARM_MS)) want(synced);
  };
  setTimeout(() => void tick(), FIRST_MS).unref();
  setInterval(() => void tick(), CHECK_MS).unref();
}
