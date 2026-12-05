// Link previews (Open Graph / Twitter cards, what Discord and Slack show) of a filtered meta view: the home
// page or /archetypes with a range, a platform, Old School's rule set, top 8, an event size, a region or
// (on /archetypes) a card filter. Title and description say which view it is; the og:image URL carries the
// filters a shared link keeps (lib/share-links.ts), so app/opengraph-image.tsx draws that view's bars.
// Unfiltered views keep their own title, description and image (lib/site.ts shareImageMeta).
//
// Pure (the data comes in as MetaSummary, from lib/meta-preview-data.ts); unit-tested in
// lib/__tests__/meta-preview.test.ts.
import { monthRangeLabel } from "./dates";
import { monthsBetween, paramsToFilters, RULES_FILTER_OPTIONS, type Filters, type SearchParams } from "./filters";
import { formatLabel, type GameFormat } from "./formats";
import { META_IMAGE_PATHS, shareCheck, type ShareBounds } from "./share-links";

export type MetaPage = "/" | "/archetypes";

const MODE_KEYS = new Set(["format", "cur", "ce"]);
const CARD_KEYS = ["card", "not"] as const;

/** The view a preview describes: the page's parsed filters, and the card filter's words ("with Lightning Bolt"). */
export interface MetaView {
  format: GameFormat;
  f: Filters;
  explicitRange: boolean; // `from` or `to` in the URL: the range is named, not "last 3 months"
  cards: string | null;
}

/** What the description and the image need: counts for the view, and its most played archetypes. */
export interface MetaSummary {
  decks: number;
  events: number;
  archetypes: number; // archetypes in the view (with a card filter: those with a list matching it)
  top: { name: string; share: number }[]; // most played first
}

/** A query string's pairs from page search params (repeated keys kept, in order). */
export function searchPairs(sp: SearchParams): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) out.push([k, x]);
  return out;
}

/** Page search params from pairs (repeated keys as arrays). */
export function pairsToSearch(pairs: [string, string][]): SearchParams {
  const sp: SearchParams = {};
  for (const [k, v] of pairs) {
    const was = sp[k];
    sp[k] = was === undefined ? v : Array.isArray(was) ? [...was, v] : [was, v];
  }
  return sp;
}

/**
 * Whether the page's URL asks for a filtered view: a filter-bar value other than its default (the same
 * reading the page makes, lib/filters.ts paramsToFilters), or, on /archetypes, a card in the card filter.
 */
export function isFilteredView(page: MetaPage, sp: SearchParams): boolean {
  const v = paramsToFilters(sp);
  if (Object.values(v).some((x) => x !== undefined)) return true;
  return page === "/archetypes" && CARD_KEYS.some((k) => searchPairs(sp).some(([key, val]) => key === k && val.trim() !== ""));
}

/** The rule set's words in a title: "X-point", "Eternal Central"…; "local-rules" for the catch-all. */
function rulesWord(key: string | null | undefined): string | null {
  if (!key) return null;
  if (key === "other") return "local-rules";
  return RULES_FILTER_OPTIONS.find((r) => r.key === key)?.label ?? null;
}

/** "Nov 2025 – Oct 2026" when the URL names the range, else "last 3 months" (the default, counted). */
export function rangeWords(v: MetaView): string {
  if (v.explicitRange) return monthRangeLabel(v.f.from, v.f.to);
  const n = monthsBetween(v.f.from, v.f.to).length;
  return n === 1 ? "last month" : `last ${n} months`;
}

/** The view's name without its range: "Old School X-point meta", "Premodern MTGO top-8 meta in Spain at 32+ player events". */
export function viewName(v: MetaView): string {
  const before = [
    formatLabel(v.format),
    v.format === "oldschool" ? rulesWord(v.f.rules) : null,
    v.f.platform === "mtgo" ? "MTGO" : v.f.platform === "paper" ? "paper" : null,
    v.f.top8 ? "top-8" : null,
  ].filter(Boolean);
  const after = [v.f.country ? `in ${v.f.country}` : null, v.f.minPlayers ? `at ${v.f.minPlayers}+ player events` : null, v.cards || null].filter(Boolean);
  return [...before, v.cards ? "archetypes" : "meta", ...after].join(" ");
}

/** The preview's title (the brand is added by the page): "Old School X-point meta, Nov 2025 – Oct 2026". */
export function metaPreviewTitle(v: MetaView): string {
  return `${viewName(v)}, ${rangeWords(v)}`;
}

const share = (x: number) => `${(100 * x).toFixed(1)}%`;
const count = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

/** "Old School X-point meta, Nov 2025 – Oct 2026: 182 decks from 23 events. Most played: The Deck 21.4%, …." */
export function metaPreviewDescription(v: MetaView, s: MetaSummary): string {
  const head = `${viewName(v)}, ${rangeWords(v)}`;
  if (!s.decks) return `${head}: no decks reported for these filters.`;
  const top = s.top.slice(0, 3);
  const most = top.length ? ` Most played: ${top.map((t) => `${t.name} ${share(t.share)}`).join(", ")} of decks.` : "";
  if (v.cards) return `${head}: ${count(s.archetypes, "archetype")} ${v.cards} among ${count(s.decks, "deck")} from ${count(s.events, "event")}.${most}`;
  return `${head}: ${count(s.decks, "deck")} from ${count(s.events, "event")}.${most}`;
}

/** The kicker words of the share image beyond the format: "X-POINT · MTGO · TOP 8 · 32+ PLAYERS" (CSS upper-cases them). */
export function imageQualifiers(v: MetaView): string[] {
  return [
    v.format === "oldschool" ? (rulesWord(v.f.rules)?.replace("local-rules", "local rules") ?? null) : null,
    v.f.platform === "mtgo" ? "MTGO" : v.f.platform === "paper" ? "Paper" : null,
    v.f.top8 ? "Top 8" : null,
    v.f.minPlayers ? `${v.f.minPlayers}+ players` : null,
    v.f.country,
    v.cards,
  ].filter((x): x is string => !!x);
}

/**
 * The filters of the page's URL that a shared link keeps (lib/share-links.ts: checked, clamped, in one
 * order), as pairs without format, currency and CE; [] when none survive or the bounds are unknown.
 */
export function keptFilters(page: MetaPage, sp: SearchParams, format: GameFormat, ce: boolean, bounds: ShareBounds | null): [string, string][] {
  const qs = new URLSearchParams(searchPairs(sp)).toString();
  const { url } = shareCheck(`${page}${qs ? `?${qs}` : ""}`, format, ce, bounds);
  const q = url.indexOf("?");
  return q < 0 ? [] : [...new URLSearchParams(url.slice(q + 1))].filter(([k]) => !MODE_KEYS.has(k));
}

/**
 * The share image's URL for kept filters: `/opengraph-image?<filters>[&format=oldschool]`, written by
 * shareCheck itself so the image request is canonical (the page cache answers it, no redirect). Null when
 * nothing is kept: the page keeps the site's image (shareImageMeta). No currency: the bars have no prices.
 */
export function metaImageUrl(kept: [string, string][], format: GameFormat, bounds: ShareBounds | null): string | null {
  if (!kept.length) return null;
  const p = new URLSearchParams(kept.filter(([k]) => !MODE_KEYS.has(k)));
  if (format === "oldschool") p.set("format", "oldschool");
  const { url, filtered } = shareCheck(`${META_IMAGE_PATHS[0]}?${p}`, format, false, bounds);
  return filtered ? url : null;
}

/** The kept filters of a share image's own query string (the image route's reading; bad values dropped). */
export function imageFilters(search: string, format: GameFormat, bounds: ShareBounds | null): [string, string][] {
  const qs = search.startsWith("?") ? search.slice(1) : search;
  const { url } = shareCheck(`${META_IMAGE_PATHS[0]}${qs ? `?${qs}` : ""}`, format, false, bounds);
  const q = url.indexOf("?");
  return q < 0 ? [] : [...new URLSearchParams(url.slice(q + 1))].filter(([k]) => !MODE_KEYS.has(k));
}
