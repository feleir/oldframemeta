// URL state for the meta and archetype pages. Every filter lives in the query string, the game
// format and the price currency included (`format=oldschool`, `cur=usd`; Premodern and EUR are
// the defaults and are left out), so a link opens the same view for anyone, cookie or not
// (see proxy.ts).
import type { Currency } from "./currency";
import type { GameFormat } from "./formats";
import { one } from "./routes";

export type Platform = "all" | "paper" | "mtgo";

export interface Filters {
  from: string; // YYYY-MM
  to: string; // YYYY-MM
  minPlayers: number;
  platform: Platform;
  top8: boolean;
  country?: string | null; // events in one country (events.country); null = everywhere
  rules?: string | null; // Old School rule set (events.ruleset); null = all
  format?: GameFormat; // the format the filters belong to (default Premodern)
  currency?: Currency; // the currency prices are shown in (default EUR)
  clampedFrom?: string | null; // the `from` asked for when it was before the first month with data (the range starts there instead)
}

/** Default range in months: Old School has far fewer events, so a year. */
export function defaultMonths(format: GameFormat): number {
  return format === "oldschool" ? 12 : 3;
}

/** The filter bar's `rules` choices (events.ruleset). Not lib/rulesets.ts RULESETS, the Old School rule-set definitions. */
export const RULES_FILTER_OPTIONS = [
  { key: "xpoint", label: "X-point", hint: "10-point budget on Atlantic rules" },
  { key: "ec", label: "Eternal Central", hint: "Eternal Central rules" },
  { key: "atlantic", label: "Atlantic", hint: "Atlantic 93/94 rules" },
  { key: "swedish", label: "Swedish", hint: "Swedish rules" },
  { key: "other", label: "Other rules", hint: "Local rule sets (LCOS, Molins, Madrid, Paladin…) or not stated in the event name" },
] as const;

export type SearchParams = Record<string, string | string[] | undefined>;

/**
 * The filter bar's query-string keys, in the order links write them: what a form, the deck builder's
 * fragment or a remembered context carries over. Format and currency travel apart (`format`, `cur`).
 */
export const FILTER_KEYS = ["from", "to", "minPlayers", "platform", "top8", "region", "rules"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/**
 * The filter bar's values as a URL holds them, each one checked (a month, a player count, a known
 * platform and rule set), with defaults and anything unreadable left undefined. parseFilters
 * completes them into Filters with the data's months; the deck builder keeps them as they are.
 */
export interface FilterParams {
  from: string | undefined;
  to: string | undefined;
  minPlayers: number | undefined;
  platform: "paper" | "mtgo" | undefined;
  top8: true | undefined;
  region: string | undefined; // Filters.country
  rules: string | undefined; // a RULES_FILTER_OPTIONS key
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthLabel(month: string): string {
  const [y, m] = month.split("-");
  return `${MONTH_NAMES[Number(m) - 1]} ${y}`;
}

function clampMonth(v: string | undefined, fallback: string, lo: string, hi: string): string {
  if (!v || !MONTH.test(v)) return fallback;
  return v < lo ? lo : v > hi ? hi : v;
}

/** The filter values in a query string (page search params, or URLSearchParams), checked; see FilterParams. */
export function paramsToFilters(sp: SearchParams | URLSearchParams): FilterParams {
  const get = (k: FilterKey) => (sp instanceof URLSearchParams ? (sp.get(k) ?? undefined) : one(sp[k]));
  const month = (v: string | undefined) => (v && MONTH.test(v) ? v : undefined);
  const mp = parseInt(get("minPlayers") ?? "", 10);
  const pf = get("platform");
  return {
    from: month(get("from")),
    to: month(get("to")),
    minPlayers: Number.isFinite(mp) && mp > 0 ? Math.min(mp, 10000) : undefined,
    platform: pf === "paper" || pf === "mtgo" ? pf : undefined,
    top8: get("top8") === "1" || undefined,
    region: (get("region") ?? "").trim().slice(0, 60) || undefined,
    rules: RULES_FILTER_OPTIONS.find((r) => r.key === get("rules"))?.key,
  };
}

/** Filter values as query-string pairs, in FILTER_KEYS order (unset ones left out). */
export function filtersToParams(v: Partial<FilterParams>): [string, string][] {
  const out: [string, string][] = [];
  if (v.from) out.push(["from", v.from]);
  if (v.to) out.push(["to", v.to]);
  if (v.minPlayers) out.push(["minPlayers", String(v.minPlayers)]);
  if (v.platform) out.push(["platform", v.platform]);
  if (v.top8) out.push(["top8", "1"]);
  if (v.region) out.push(["region", v.region]);
  if (v.rules) out.push(["rules", v.rules]);
  return out;
}

/** Parsed filters back as values (defaults left out), for filtersToParams or the deck builder's base. */
export function filterParamsOf(f: Filters): FilterParams {
  return {
    from: f.from,
    to: f.to,
    minPlayers: f.minPlayers || undefined,
    platform: f.platform === "all" ? undefined : f.platform,
    top8: f.top8 || undefined,
    region: f.country || undefined,
    rules: f.rules || undefined,
  };
}

/** Parse filters; `first`/`last` are the first and last months with data, `format` and `currency` the request's. */
export function parseFilters(sp: SearchParams, first: string, last: string, format: GameFormat = "premodern", currency: Currency = "eur"): Filters {
  const v = paramsToFilters(sp);
  const defMonths = defaultMonths(format);
  const defFrom = addMonths(last, -(defMonths - 1)) < first ? first : addMonths(last, -(defMonths - 1));
  let from = clampMonth(v.from, defFrom, first, last);
  let to = clampMonth(v.to, last, first, last);
  if (from > to) [from, to] = [to, from];
  return {
    from,
    to,
    minPlayers: v.minPlayers ?? 0,
    platform: v.platform ?? "all",
    top8: !!v.top8,
    country: v.region ?? null,
    rules: v.rules ?? null,
    format,
    currency,
    clampedFrom: v.from && v.from < first ? v.from : null,
  };
}

/** What a filtered page opens with (lib/page-filters.ts pageFilters reads the request for it). */
export interface PageFilters {
  format: GameFormat;
  currency: Currency;
  ce: boolean;
  first: string; // the first month with data
  last: string; // the last month with data
  partial: string | null; // the last month when it is still under way (lib/queries dataMonths)
  through: string | null; // the newest event's date
  f: Filters; // parseFilters(sp, first, last, format, currency)
  allMonths: string[]; // every month with data, first to last: the filter bar's choices
}

/** The PageFilters for search params and the request's settings (pure; pageFilters supplies them). */
export function pageFiltersOf(
  sp: SearchParams,
  r: { format: GameFormat; currency: Currency; ce: boolean; first: string; last: string; partial: string | null; through: string | null },
): PageFilters {
  return { ...r, f: parseFilters(sp, r.first, r.last, r.format, r.currency), allMonths: monthsBetween(r.first, r.last) };
}

/** Parse "YYYY-MM..YYYY-MM" (compare ranges). */
export function parseRange(v: string | string[] | undefined, first: string, last: string): [string, string] | null {
  const s = one(v);
  if (!s) return null;
  const [a, b] = s.split("..");
  if (!MONTH.test(a ?? "") || !MONTH.test(b ?? "")) return null;
  const lo = clampMonth(a, first, first, last);
  const hi = clampMonth(b, last, first, last);
  return lo <= hi ? [lo, hi] : [hi, lo];
}

/** Query string for filters, omitting defaults where possible. */
export function filtersQuery(f: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams(filtersToParams(filterParamsOf(f)));
  if (f.format === "oldschool") p.set("format", "oldschool");
  if (f.currency === "usd") p.set("cur", "usd");
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

export function describeFilters(f: Filters): string {
  const parts = [f.from === f.to ? monthLabel(f.from) : `${monthLabel(f.from)} – ${monthLabel(f.to)}`];
  if (f.platform !== "all") parts.push(f.platform === "mtgo" ? "MTGO" : "paper");
  if (f.minPlayers) parts.push(`events with ${f.minPlayers}+ players`);
  if (f.top8) parts.push("top-8 decks only");
  if (f.country) parts.push(f.country);
  if (f.rules) parts.push(`${RULES_FILTER_OPTIONS.find((r) => r.key === f.rules)?.label ?? f.rules} events`);
  return parts.join(" · ");
}
