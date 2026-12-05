// The Cards page's model (app/cards/page.tsx only loads and renders): play rates now against the range
// before (cardRateRows), the cards rising and falling in play, including those gone from the lists
// (cardMovers), the biggest price moves among the most played (priceMoves), and for brewers the
// breakouts (cards that were rare and now show up several times as often, which "Rising in play" misses
// because it ranks by points and so favours staples) and the unusual winners (cards in a handful of
// lists, one of which made a top 8). Pure; unit-tested in lib/__tests__/card-discovery.test.ts. The
// unusual winners' SQL is lib/queries.ts rareTopCards; the breakout thresholds are in lib/thresholds.ts.
import { isBasic } from "./cards";
import type { CardRate, CardTrend, RareTop } from "./queries";
import { isSignificant } from "./stats";
import { BREAKOUT_FACTOR, BREAKOUT_MAX_BEFORE, BREAKOUT_MIN_LISTS } from "./thresholds";
import { isPriceMove, priceMove } from "./price-move";

/** Rising and falling: cards in at least this many lists in one of the two ranges. */
export const MIN_MOVE_LISTS = 30;
/** Price moves are looked for among this many most played cards. */
export const PRICE_MOVE_CARDS = 150;

/** The field's card rates over a range (lib/queries.ts fieldCardRates). */
export interface Rates {
  lists: number;
  cards: CardRate[];
}

/** A card's play rate now and in the range before (null without one), and whether it changed beyond chance. */
export interface CardRow extends CardRate {
  rate: number;
  prevRate: number | null;
  significant: boolean;
}

/** Every card played now (basic lands aside), most played first, with its rate before. */
export function cardRateRows(now: Rates, before: Rates | null): CardRow[] {
  const prevBy = new Map((before?.cards ?? []).map((c) => [c.oracle_id, c]));
  return now.cards
    .filter((c) => !isBasic(c.type_line))
    .map((c) => {
      const p = prevBy.get(c.oracle_id);
      const prevRate = before && before.lists ? (p?.playing ?? 0) / before.lists : null;
      return {
        ...c,
        rate: now.lists ? c.playing / now.lists : 0,
        prevRate,
        significant: !!before && before.lists > 0 && isSignificant(p?.playing ?? 0, before.lists, c.playing, now.lists),
      };
    });
}

/**
 * The `top` cards that rose and fell most in play beyond chance, among those in MIN_MOVE_LISTS+ lists in
 * either range; cards that left the lists altogether fell too (the range before's cards missing now).
 */
export function cardMovers(rows: CardRow[], before: Rates | null, top = 8): { rising: CardRow[]; falling: CardRow[] } {
  const prevBy = new Map((before?.cards ?? []).map((c) => [c.oracle_id, c]));
  const movers = rows.filter(
    (r) => r.significant && r.prevRate !== null && (r.playing >= MIN_MOVE_LISTS || (prevBy.get(r.oracle_id)?.playing ?? 0) >= MIN_MOVE_LISTS),
  );
  const now = new Set(rows.map((r) => r.oracle_id));
  const gone: CardRow[] = before
    ? before.cards
        .filter((c) => c.playing >= MIN_MOVE_LISTS && !now.has(c.oracle_id) && !isBasic(c.type_line))
        .map((c) => ({ ...c, playing: 0, main: 0, archetypes: 0, rate: 0, prevRate: before.lists ? c.playing / before.lists : 0, significant: true }))
    : [];
  const delta = (r: CardRow) => r.rate - (r.prevRate ?? 0);
  return {
    rising: movers
      .filter((r) => delta(r) > 0)
      .sort((a, b) => delta(b) - delta(a))
      .slice(0, top),
    falling: [...movers, ...gone]
      .filter((r) => delta(r) < 0)
      .sort((a, b) => delta(a) - delta(b))
      .slice(0, top),
  };
}

/** Among the PRICE_MOVE_CARDS most played, the `top` biggest price moves of 10%+ (cards of 1+ now and before). */
export function priceMoves(rows: CardRow[], trends: Map<string, CardTrend>, top = 8): { r: CardRow; t: CardTrend; change: number }[] {
  return rows
    .slice(0, PRICE_MOVE_CARDS)
    .flatMap((r) => {
      const t = trends.get(r.oracle_id);
      // Cards worth at least 1 before and now: smaller prices move by whole percents on a cent.
      const change = t && (t.before ?? 0) >= 1 && (t.price ?? 0) >= 1 ? priceMove(t.now, t.before) : null;
      return t && change !== null ? [{ r, t, change }] : [];
    })
    .filter((x) => isPriceMove(x.change, 0.1))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, top);
}

/** The unusual winners to show: the biggest events first, then the newest. */
export function unusualWinners(rare: RareTop[], top = 10): RareTop[] {
  return [...rare].sort((a, b) => (b.players ?? 0) - (a.players ?? 0) || b.date.localeCompare(a.date)).slice(0, top);
}


export interface RateRow {
  oracle_id: string;
  playing: number; // lists playing it in the range
  rate: number; // share of the range's lists
  prevRate: number | null; // the same in the range before (null without one)
  significant: boolean; // the change is beyond chance (two-proportion test)
}

/** Cards that went from rare to several times as common, most played now first. */
export function breakouts<T extends RateRow>(rows: T[], top = 8): T[] {
  return rows
    .filter(
      (r) =>
        r.prevRate !== null &&
        r.significant &&
        r.prevRate < BREAKOUT_MAX_BEFORE &&
        r.playing >= BREAKOUT_MIN_LISTS &&
        r.rate >= BREAKOUT_FACTOR * Math.max(r.prevRate, 1e-9),
    )
    .sort((a, b) => b.rate - a.rate || a.oracle_id.localeCompare(b.oracle_id))
    .slice(0, top);
}
