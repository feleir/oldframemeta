// One log line per page view, so usage can decide what stays (review 30 Oct 2026, D6). No
// cookies, no addresses, no user agent stored: the path, the format, the names of the query
// parameters (not their values, except the format), whether a bot asked, the status, whether
// the page cache answered (hit, stale, miss, or revalidate: the site re-rendering a page for itself, counted as a
// bot), the time taken, and how the request arrived: what Sec-Fetch-Site said and whether a Referer on this site came
// with it (yes or no, never the referer itself). With the page/nav field (nav: an RSC navigation, `rsc: 1`) they tell
// a visitor moving through the site from a client fetching URLs one by one with a browser's user agent (21 Nov 2026).
// `fly logs | grep '^pv '` reads them; once an hour
// a `pv-summary` line gives the 20 most viewed paths by people since the last summary, so a
// week of logs reads in a few lines. PAGEVIEW_LOG=0 turns it off. Each answer is also counted, by
// status class only, for the self-check's last 5 minutes (lib/page-health.ts, read by lib/health.ts).
//
// Installed from instrumentation.ts after the page cache, so its wrapper is the outermost one and
// sees cached answers too. Pure helpers (pageViewOf, pvLine, summaryLine) are unit-tested.
import { appendFile, rename, stat } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { clientIp, clientTagOf } from "./client-ip";
import { parseFormat } from "./formats";
import { newWindow, pageStats, record, type PageStats } from "./page-health";
import { processSingleton } from "./process-singleton";

// A fixed path: one read from the environment makes the build trace the whole project.
const PV_LOG = "/tmp/pageviews.log";
let pvWrites = 0;
function fileLine(line: string) {
  void (async () => {
    if (++pvWrites % 500 === 0) {
      const size = await stat(PV_LOG).then((s) => s.size).catch(() => 0);
      if (size > 2_000_000) await rename(PV_LOG, `${PV_LOG}.1`).catch(() => null);
    }
    await appendFile(PV_LOG, `${line}\n`);
  })().catch(() => null);
}
const header1 = (req: IncomingMessage, n: string) => {
  const v = req.headers[n];
  return Array.isArray(v) ? v[0] : (v ?? "");
};
/** The bot's product token ("Googlebot/2.1", "AhrefsBot"), not the whole user agent. */
function agentName(req: IncomingMessage): string {
  const ua = header1(req, "user-agent");
  return (/([A-Za-z-]*(bot|crawl|spider|slurp)[A-Za-z-]*)(\/[\d.]+)?/i.exec(ua)?.[0] ?? ua.split(" ")[0] ?? "-").slice(0, 40);
}
/** A short salted hash of the client address (lib/client-ip.ts): enough to tell one busy client from many today, not who it is. */
const clientTag = (req: IncomingMessage) => clientTagOf(clientIp(req));

const NOT_PAGE = /^\/(_next|api)\/|\.[a-z0-9]+$/i;
export const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|curl|wget|python|headless|lighthouse/i;
const SUMMARY_MS = 3600_000;

export interface PageView {
  path: string; // pathname, with archetype/card/deck slugs kept (they are the content)
  params: string[]; // query parameter names, sorted, without format
  format: string | null; // ?format= when given
  kind: "page" | "nav"; // a full page, or a client navigation (RSC payload: `rsc: 1`)
  bot: boolean;
  fetchSite: FetchSite; // Sec-Fetch-Site; "-" when missing (an old browser, or not a browser)
  ownRef: boolean; // a Referer on this site's host (the request's Host, www. and the port aside)
}

const FETCH_SITES = ["same-origin", "same-site", "cross-site", "none"] as const;
export type FetchSite = (typeof FETCH_SITES)[number] | "-" | "other";

function fetchSiteOf(v: string): FetchSite {
  if (!v) return "-";
  const s = v.trim().toLowerCase();
  return (FETCH_SITES as readonly string[]).includes(s) ? (s as FetchSite) : "other";
}

const bareHost = (h: string) => h.toLowerCase().replace(/:\d+$/, "").replace(/^www\./, "");

/** Whether `referer` is a URL on `host` (the request's Host header), www. and the port aside. */
export function ownReferer(referer: string, host: string): boolean {
  if (!referer || !host) return false;
  try {
    return bareHost(new URL(referer).host) === bareHost(host);
  } catch {
    return false;
  }
}

/** The view a request represents, or null when it is not one (assets, API, prefetches, non-GET). */
export function pageViewOf(method: string | undefined, url: string | undefined, headers: Record<string, string | string[] | undefined>): PageView | null {
  if (method !== "GET" || !url?.startsWith("/")) return null;
  const h = (n: string) => {
    const v = headers[n];
    return Array.isArray(v) ? v.join(",") : (v ?? "");
  };
  if (h("next-router-prefetch") || h("purpose") === "prefetch" || h("sec-purpose").includes("prefetch")) return null;
  const u = new URL(url, "http://localhost");
  if (NOT_PAGE.test(u.pathname)) return null;
  const params = [...new Set([...u.searchParams.keys()])].filter((k) => k !== "format" && k !== "_rsc").sort();
  const f = u.searchParams.get("format");
  return {
    path: u.pathname.length > 120 ? u.pathname.slice(0, 120) : u.pathname,
    params,
    format: parseFormat(f),
    kind: h("rsc") === "1" ? "nav" : "page",
    bot: !h("user-agent") || BOT.test(h("user-agent")),
    fetchSite: fetchSiteOf(h("sec-fetch-site")),
    ownRef: ownReferer(h("referer"), h("host")),
  };
}

/** `pv <status> <page|nav> <user|bot> <format> <path> <parameter names> <cache> <ms>ms sfs=<Sec-Fetch-Site|-> ref=<yes|no>`. */
export function pvLine(status: number, view: PageView, cache: unknown, ms: number): string {
  return `pv ${status} ${view.kind} ${view.bot ? "bot" : "user"} ${view.format ?? "-"} ${view.path} ${view.params.join(",") || "-"} ${cache} ${ms}ms sfs=${view.fetchSite} ref=${view.ownRef ? "yes" : "no"}`;
}

/**
 * The view once answered: the site's own re-render (lib/page-cache.ts answered `x-page-cache: revalidate`, which it
 * does only for a request it verified as its own) counts with the bots, not as a person. Decided from the answer,
 * not the request, since anyone can send the request header.
 */
export function answeredView(view: PageView, cache: unknown): PageView {
  return cache === "revalidate" ? { ...view, bot: true } : view;
}

/** `pv-summary since=… views=N bots=N top=/:12,/budget:8,…` from path counts. */
export function summaryLine(since: Date, counts: Map<string, number>, bots: number): string {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20);
  return `pv-summary since=${since.toISOString().slice(0, 16)}Z views=${total} bots=${bots} top=${top.map(([p, n]) => `${p}:${n}`).join(",")}`;
}

/** The path a summary counts: the pathname, marked `?os` for an explicit Old School view. */
export const summaryKey = (v: PageView) => (v.format === "oldschool" ? `${v.path}?os` : v.path);

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * Whether an answer went to the site itself: a re-render lib/page-cache.ts verified as its own (`revalidate`), or any
 * request from this machine (the warm-up's second ask of a page "as a visitor would", lib/warm.ts, has no header).
 * Decided from the answer and the socket, never from a header anyone can send. The health counts leave these out.
 */
export function ownAnswer(cache: unknown, remoteAddress: string | undefined): boolean {
  return cache === "revalidate" || LOOPBACK.has(remoteAddress ?? "");
}

const hook = processSingleton("pageviews", () => ({ installed: false }));
// The last 5 minutes' answers, for the self-check (lib/page-health.ts; lib/health.ts reads them with pageAnswers).
const answers = processSingleton("pageAnswers", () => ({ window: newWindow(), counting: false }));

/** How page views were answered over the last 5 minutes; null when page views are not logged (PAGEVIEW_LOG=0). */
export function pageAnswers(now = Date.now()): PageStats | null {
  return answers.counting ? pageStats(answers.window, now) : null;
}

export function installPageViews() {
  if (process.env.PAGEVIEW_LOG === "0" || hook.installed) return;
  hook.installed = true;
  answers.counting = true;
  let since = new Date();
  let counts = new Map<string, number>();
  let bots = 0;
  setInterval(() => {
    if (counts.size || bots) console.log(summaryLine(since, counts, bots));
    since = new Date();
    counts = new Map();
    bots = 0;
  }, SUMMARY_MS).unref();
  const emit = http.Server.prototype.emit as (this: http.Server, ...a: unknown[]) => boolean;
  http.Server.prototype.emit = function (this: http.Server, ...args: unknown[]) {
    if (args[0] === "request") {
      const [, req, res] = args as [string, IncomingMessage, ServerResponse];
      try {
        const asked = pageViewOf(req.method, req.url, req.headers);
        if (asked) {
          const start = Date.now();
          // An answer that ends in `close` without `finish`: the visitor (or Cloudflare, or Fly's proxy) gave up
          // waiting. No pv line (as before), but counted for the self-check as abandoned, with the time waited.
          res.once("close", () => {
            if (res.writableFinished) return;
            try {
              const cache = res.getHeader("x-page-cache") ?? "-";
              const view = answeredView(asked, cache);
              const own = ownAnswer(cache, req.socket?.remoteAddress);
              record(answers.window, { status: res.statusCode, ms: Date.now() - start, abandoned: true, cache: String(cache), bot: view.bot, own }, Date.now());
            } catch {
              // counting never breaks a request
            }
          });
          res.once("finish", () => {
            const cache = res.getHeader("x-page-cache") ?? "-";
            const view = answeredView(asked, cache);
            const ms = Date.now() - start;
            const line = pvLine(res.statusCode, view, cache, ms);
            console.log(line);
            record(answers.window, { status: res.statusCode, ms, cache: String(cache), bot: view.bot, own: ownAnswer(cache, req.socket?.remoteAddress) }, Date.now());
            // Also on the machine (PV_LOG, about 2 MB kept), with the user agent's product name for bots and
            // a short hash of the address for people, so a crawler posing as a browser shows up as one busy
            // client; read it with `fly ssh console` (fly logs keeps little).
            // Then: through Cloudflare or not (cf-ray), its country, and where the request came from (same
            // site, another site, none), to tell people from crawlers.
            const ref = header1(req, "referer");
            let from = "noref";
            try {
              from = ref ? new URL(ref).host + (new URL(ref).pathname === "/" ? "" : "/…") : "noref";
            } catch {
              from = "badref";
            }
            from += `:${header1(req, "sec-fetch-site") || "nosfs"}`;
            fileLine(
              `${new Date().toISOString()} ${line} ${view.bot ? agentName(req) : clientTag(req)} ${header1(req, "cf-ray") ? "cf" : "direct"} ${header1(req, "cf-ipcountry") || "-"} ${from}`,
            );
            if (res.statusCode !== 200) return;
            if (view.bot) bots++;
            else counts.set(summaryKey(view), (counts.get(summaryKey(view)) ?? 0) + 1);
          });
        }
      } catch {
        // logging never breaks a request
      }
    }
    return emit.apply(this, args);
  } as typeof http.Server.prototype.emit;
}
