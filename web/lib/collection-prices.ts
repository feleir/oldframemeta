// The Budget page's collection prices (components/budget/CollectionPrices.tsx), the parts with no browser in them:
// which requests it makes (one per MAX_PRICE_ARCHETYPES shown archetypes, GET /api/archetype-prices), how answers
// are kept (by the request URLs they answer, so a filter, currency, format or CE change never shows the last
// page's numbers), and the "Cheapest to finish" order (rows without an estimate last). Unit-tested in
// lib/__tests__/collection-prices.test.ts.
import type { Currency } from "./currency";
import type { GameFormat } from "./formats";
import type { PriceRow } from "./still-to-pay";

/** Archetypes per request (the route refuses more). Budget shows up to every archetype of a format: ~200 in Old School. */
export const MAX_PRICE_ARCHETYPES = 100;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The route's `arch` values ("burn,the-deck", repeated or not) as distinct slugs; null past MAX_PRICE_ARCHETYPES. */
export function priceSlugs(values: string[]): string[] | null {
  const out: string[] = [];
  for (const v of values)
    for (const s of v.split(",")) {
      const slug = s.trim();
      if (slug.length <= 80 && SLUG.test(slug) && !out.includes(slug)) out.push(slug);
    }
  return out.length > MAX_PRICE_ARCHETYPES ? null : out;
}

export interface PricesRequest {
  url: string;
  slugs: string[];
}

/**
 * The requests for the shown archetypes: sorted, so the same set is the same URL (cacheable, lib/api-response.ts
 * modeCache), MAX_PRICE_ARCHETYPES a request, each naming the filters, format, currency and CE choice the page shows.
 */
export function pricesRequests(slugs: string[], query: string, format: GameFormat, currency: Currency, ce: boolean | null): PricesRequest[] {
  const all = [...new Set(slugs.filter(Boolean))].sort();
  const out: PricesRequest[] = [];
  for (let i = 0; i < all.length; i += MAX_PRICE_ARCHETYPES) {
    const part = all.slice(i, i + MAX_PRICE_ARCHETYPES);
    const p = new URLSearchParams(query);
    p.delete("arch");
    p.set("arch", part.join(","));
    p.set("format", format);
    p.set("cur", currency);
    if (ce !== null) p.set("ce", ce ? "1" : "0");
    out.push({ url: `/api/archetype-prices?${p}`, slugs: part });
  }
  return out;
}

/** What the page has: the lists answered for `key` (the request URLs together), null where there is no estimate. */
export interface PricesState {
  key: string;
  lists: Map<string, PriceRow[] | null>;
}

export const EMPTY_PRICES: PricesState = { key: "", lists: new Map() };

/**
 * One request's answer into the state: answers for another key (inputs changed since) start afresh, and every slug
 * asked takes its new value, null included, so an empty answer clears what the row showed.
 */
export function mergeAnswer(state: PricesState, key: string, answer: Map<string, PriceRow[] | null>): PricesState {
  const lists = new Map(state.key === key ? state.lists : []);
  for (const [slug, rows] of answer) lists.set(slug, rows && rows.length ? rows : null);
  return { key, lists };
}

/** The lists to show for the current inputs: none from an earlier key. */
export const listsFor = (state: PricesState, key: string) => (state.key === key ? state.lists : EMPTY_PRICES.lists);

/**
 * "Cheapest to finish": rows with a number, cheapest first (ties in the page's order), then the rest (no estimate,
 * or not answered yet) in the page's order, never as if they cost the most.
 */
export function finishOrder<T>(items: T[], toPay: (it: T) => number | null | undefined): T[] {
  const priced: { it: T; i: number; x: number }[] = [];
  const rest: T[] = [];
  items.forEach((it, i) => {
    const x = toPay(it);
    if (typeof x === "number" && Number.isFinite(x)) priced.push({ it, i, x });
    else rest.push(it);
  });
  priced.sort((a, b) => a.x - b.x || a.i - b.i);
  return [...priced.map((p) => p.it), ...rest];
}

/** How long to wait before asking again after a 429: its Retry-After (seconds), 1 to 10 s; 2 s without one. */
export function retryDelayMs(retryAfter: string | null): number {
  const s = Number(retryAfter);
  return Number.isFinite(s) && s > 0 ? Math.min(10, Math.max(1, s)) * 1000 : 2000;
}
