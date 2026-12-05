// Which query parameters a link opened from outside the site keeps (lib/page-cache.ts).
//
// Since 12 Nov 2026 a full-page load of a filtered URL that does not come from the site itself
// (Sec-Fetch-Site other than same-origin) is redirected to the page without its filters: a scraper
// walking filter links through ~1,200 rotating addresses (the archetype pages' list-over-time cells,
// `?month=&card=&board=…`) cost one uncached render per combination and took the site down. That also
// stripped every shared link ("look at Burn on MTGO since August"). Now the cheap, bounded parameters
// each page really reads survive, checked and written one way, so the combinations stay few:
//
//   every page with the filter bar   from, to (months with data), platform, top8, minPlayers (the bar's
//                                    sizes), rules (Old School's rule sets), region (a country an event
//                                    has, in its own spelling; only where the format has regions).
//                                    /matchups keeps these and nothing else (its table has no options)
//   /archetypes, /decks, /rogue      + a card filter of up to 3 known cards (card, not, match, board)
//   /archetypes/<slug>               + gran (the format's steps), evo=side; never the Results filters
//                                    (month, week, period, card, place, sort, page…: the cells' links)
//   /rogue                           + the card filter, size (16/64; 32 is the default), wins=1, maxPrice (the format's presets)
//   /cards                           + type, all=1, q (a search of up to 40 characters, lower-cased)
//   /budget                          + budget (the format's presets, or any)
//   /build                           + one of arch (a known archetype), card (a known card), deck (an id)
//   /compare                         d (2–4 deck ids), diff=1
//   /xpoints                         board=side
//   /events                          platform, size (lib/events.ts EVENT_SIZES), region (a known country), month (a
//                                    month with data), rules (Old School's), leagues=1; never page
//   /opengraph-image, /twitter-image the meta share image of a filtered / or /archetypes link (lib/meta-preview.ts):
//                                    the filter bar's parameters and the card filter, as /archetypes
//   format, cur, ce                  kept when valid (months outside the data are clamped to it)
//
// Anything else is dropped, and the visitor is told (components/site/FiltersRemoved.tsx). The kept
// parameters are written in one order, values normalised (a card's own spelling), so equal views
// share one URL and one cache entry. Pure; unit-tested in lib/__tests__/share-links.test.ts.
import { isCurrency } from "./currency";
import { FILTER_KEYS, RULES_FILTER_OPTIONS } from "./filters";
import { EVENT_SIZES } from "./events";
import { budgetSettings, isGameFormat, profile, type GameFormat } from "./formats";

/** What the checks need to know about the data, per format (lib/page-cache.ts loads it after each data load). */
export interface ShareBounds {
  first: string; // first and last month with data
  last: string;
  card: (name: string) => string | null; // a card's own name from a spelling (nameKey), or null when unknown
  archetype: (slug: string) => boolean;
  country: (name: string) => string | null; // an event country in its own spelling (case aside), or null when no event has it
}

export interface ShareCheck {
  url: string; // path and the kept parameters, in canonical order
  dropped: string[]; // names of the parameters left out (not counting ones equal to the default)
  filtered: boolean; // whether `url` keeps a parameter other than format, cur and ce
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const SIZES = new Set(["8", "16", "32", "64", "128"]); // components/FilterBar.tsx
const MAX_SHARED_CARDS = 3;
const MODE_KEYS = ["format", "cur", "ce"] as const;
// Parameters that are only noise when at their default: dropped without telling the visitor.
const DEFAULTS: Record<string, string[]> = { platform: ["all"], top8: ["0", ""], minPlayers: ["0", ""], match: ["all"], diff: ["0"] };

type Pairs = [string, string][];

/** The site-wide share image (app/opengraph-image.tsx), drawn for a filtered view when its URL carries filters. */
export const META_IMAGE_PATHS = ["/opengraph-image", "/twitter-image"] as const;

/** The request header proxy.ts passes a share image's query string in (image routes are given no search params). */
export const OG_QUERY_HEADER = "x-og-query";

/** Whether a path is a share image route: the site's, or a page's (`/cards/<slug>/opengraph-image`). */
export function isShareImagePath(path: string): boolean {
  return /(^|\/)(opengraph|twitter)-image$/.test(path);
}

/** The page's kind, from its path; null for pages that keep nothing but the format and prices. */
function pageKind(path: string): string | null {
  if ((META_IMAGE_PATHS as readonly string[]).includes(path)) return "/archetypes";
  if (["/", "/archetypes", "/rogue", "/regions", "/cards", "/decks", "/budget", "/build", "/compare", "/xpoints", "/matchups", "/events"].includes(path)) return path;
  if (/^\/archetypes\/[a-z0-9-]{1,80}$/.test(path)) return "archetype";
  if (/^\/cards\/[a-z0-9-]{1,160}$/.test(path)) return "card";
  return null;
}

const FILTER_PAGES = new Set(["/", "/archetypes", "/rogue", "/regions", "/cards", "/decks", "/budget", "/build", "/matchups", "archetype", "card"]);

/** The filter bar's parameters, checked against the data's months and the format. */
function filterPairs(p: URLSearchParams, format: GameFormat, b: ShareBounds): Pairs {
  const out: Pairs = [];
  const month = (k: string) => {
    const v = p.get(k);
    return v && MONTH.test(v) ? (v < b.first ? b.first : v > b.last ? b.last : v) : null; // as parseFilters clamps it
  };
  let from = month("from");
  let to = month("to");
  if (from && to && from > to) [from, to] = [to, from];
  for (const k of FILTER_KEYS) {
    const v = p.get(k);
    if (k === "from" && from) out.push([k, from]);
    else if (k === "to" && to) out.push([k, to]);
    else if (k === "minPlayers" && v && SIZES.has(v)) out.push([k, v]);
    else if (k === "platform" && (v === "paper" || v === "mtgo")) out.push([k, v]);
    else if (k === "top8" && v === "1") out.push([k, v]);
    else if (k === "rules" && format === "oldschool" && RULES_FILTER_OPTIONS.some((r) => r.key === v)) out.push([k, v!]);
    else if (k === "region") {
      const c = regionOf(v, format, b);
      if (c) out.push([k, c]);
    }
  }
  return out;
}

/** A region parameter as a known event country (its own spelling), where the format has regions; else null. */
function regionOf(v: string | null, format: GameFormat, b: ShareBounds): string | null {
  const t = (v ?? "").trim();
  return t && t.length <= 60 && profile(format).regions ? b.country(t) : null;
}

/** A card filter of up to MAX_SHARED_CARDS known cards, in their own spelling. */
function cardPairs(p: URLSearchParams, b: ShareBounds): Pairs {
  const out: Pairs = [];
  const seen = new Set<string>();
  let withN = 0;
  for (const k of ["card", "not"] as const) {
    for (const v of p.getAll(k)) {
      const name = b.card(v);
      if (!name || seen.has(name) || seen.size >= MAX_SHARED_CARDS) continue;
      seen.add(name);
      if (k === "card") withN++;
      out.push([k, name]);
    }
  }
  if (withN > 1 && p.get("match") === "any") out.push(["match", "any"]);
  const board = p.get("board");
  if (withN > 0 && (board === "main" || board === "side")) out.push(["board", board]);
  return out;
}

/** The page's own parameters beyond the filter bar. */
function pagePairs(kind: string, p: URLSearchParams, format: GameFormat, ce: boolean, b: ShareBounds): Pairs {
  const out: Pairs = [];
  const v = (k: string) => p.get(k);
  switch (kind) {
    case "/archetypes":
    case "/decks":
      return cardPairs(p, b);
    case "archetype": {
      const gran = v("gran");
      if (gran && (profile(format).grans as readonly string[]).includes(gran)) out.push(["gran", gran]);
      if (v("evo") === "side") out.push(["evo", "side"]);
      return out;
    }
    case "/rogue": {
      out.push(...cardPairs(p, b));
      if (["16", "64"].includes(v("size") ?? "")) out.push(["size", v("size")!]); // 32 is the default (lib/rogue.ts)
      if (v("wins") === "1") out.push(["wins", "1"]);
      const max = v("maxPrice");
      if (max && (profile(format).pricePresets as readonly number[]).some((n) => String(n) === max)) out.push(["maxPrice", max]);
      return out;
    }
    case "/cards": {
      const q = (v("q") ?? "").trim().toLowerCase().replace(/\s+/g, " ");
      if (q && q.length <= 40) out.push(["q", q]);
      if (["creature", "spell", "land"].includes(v("type") ?? "")) out.push(["type", v("type")!]);
      if (v("all") === "1") out.push(["all", "1"]);
      return out;
    }
    case "/budget": {
      const presets = budgetSettings(format, ce)?.presets ?? [];
      const budget = v("budget");
      if (budget === "any" || presets.some((n) => String(n) === budget)) out.push(["budget", budget!]);
      return out;
    }
    case "/build": {
      const arch = v("arch");
      const card = v("card") === null ? null : b.card(v("card")!);
      const deck = v("deck");
      if (arch && b.archetype(arch)) out.push(["arch", arch]);
      else if (card) out.push(["card", card]);
      else if (deck && /^[1-9]\d{0,8}$/.test(deck)) out.push(["deck", deck]);
      return out;
    }
    case "/compare": {
      const ds = p.getAll("d");
      if (ds.length >= 2 && ds.length <= 4 && ds.every((d) => /^[1-9]\d{0,8}$/.test(d)) && new Set(ds).size === ds.length) {
        for (const d of ds) out.push(["d", d]);
        if (v("diff") === "1") out.push(["diff", "1"]);
      }
      return out;
    }
    case "/xpoints":
      if (v("board") === "side") out.push(["board", "side"]);
      return out;
    case "/events": {
      // lib/events.ts eventQueryParams's order and values.
      const platform = v("platform");
      if (profile(format).context === "platform" && (platform === "paper" || platform === "mtgo")) out.push(["platform", platform]);
      if ((EVENT_SIZES as readonly number[]).some((n) => String(n) === v("size"))) out.push(["size", v("size")!]);
      const region = regionOf(v("region"), format, b);
      if (region) out.push(["region", region]);
      const month = v("month");
      if (month && MONTH.test(month) && month >= b.first && month <= b.last) out.push(["month", month]);
      const rules = v("rules");
      if (format === "oldschool" && RULES_FILTER_OPTIONS.some((r) => r.key === rules)) out.push(["rules", rules!]);
      if (v("leagues") === "1") out.push(["leagues", "1"]);
      return out;
    }
  }
  return out;
}

/**
 * The link as it opens from outside the site: path, the kept parameters in canonical order, and the
 * names of the ones dropped. `bounds` null (the data's months not read yet) keeps only format and prices.
 */
export function shareCheck(url: string, format: GameFormat, ce: boolean, bounds: ShareBounds | null): ShareCheck {
  const q = url.indexOf("?");
  const path = q < 0 ? url : url.slice(0, q);
  const p = new URLSearchParams(q < 0 ? "" : url.slice(q + 1));
  const kind = pageKind(path);
  const kept: Pairs = [];
  if (kind && bounds) {
    if (FILTER_PAGES.has(kind)) kept.push(...filterPairs(p, format, bounds));
    kept.push(...pagePairs(kind, p, format, ce, bounds));
  }
  const filtered = kept.length > 0;
  const fmt = p.get("format");
  if (isGameFormat(fmt)) kept.push(["format", fmt]);
  const cur = p.get("cur");
  if (isCurrency(cur)) kept.push(["cur", cur]);
  const ceP = p.get("ce");
  if (ceP === "0" || ceP === "1") kept.push(["ce", ceP]);
  // Dropped: a parameter with fewer values kept than given (a card of several that is unknown counts),
  // unless what went was only a default or a format/price value that means nothing.
  const keptN = (k: string) => kept.filter(([x]) => x === k).length;
  const silent = (k: string) => (MODE_KEYS as readonly string[]).includes(k) || (k in DEFAULTS && p.getAll(k).every((v) => DEFAULTS[k].includes(v)));
  const dropped = [...new Set(p.keys())].filter((k) => keptN(k) < p.getAll(k).length && !silent(k));
  const qs = new URLSearchParams(kept).toString();
  return { url: `${path}${qs ? `?${qs}` : ""}`, dropped, filtered };
}

/** Where a removed filter's notice sends the visitor back to: the link as it came, when it is not too long. */
export function removedMarker(original: string): string {
  return original.length <= 1500 ? `#filters-removed=${encodeURIComponent(original)}` : "#filters-removed";
}

/** The original link in a `#filters-removed=` fragment (a path on this site only), or "" without one; null when there is no marker. */
export function readRemovedMarker(hash: string): string | null {
  if (!hash.startsWith("#filters-removed")) return null;
  const rest = hash.slice("#filters-removed".length);
  if (!rest.startsWith("=")) return "";
  let v = "";
  try {
    v = decodeURIComponent(rest.slice(1));
  } catch {
    return "";
  }
  return v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "";
}
