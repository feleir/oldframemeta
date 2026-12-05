// Two prices for every card: the card's ORIGINAL printing and its CHEAPEST printing, in EUR
// (the latest Cardmarket price guide) or USD (TCGplayer market prices via Scryfall), both in
// card_prices (lib/queries.ts picks the columns per currency).
import type { Currency } from "./currency";

/** Compact amount in the currency: €0.20, €14, €1,080; $0.20, $14, $1,080; "–" for none. */
export function money(x: number | null | undefined, cur: Currency): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return "–";
  const sign = cur === "usd" ? "$" : "€";
  if (x < 10) return `${sign}${x.toFixed(2)}`;
  return `${sign}${Math.round(x).toLocaleString("en")}`;
}

/** Value at quantile q (0..1) of a sorted array, linear interpolation. */
export function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

