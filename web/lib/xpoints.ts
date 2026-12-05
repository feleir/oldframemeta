// X-point Old School from the deck lists: each deck's points and the pointed cards behind them
// (the page uses them for the over-budget data check). Pure helpers; the rows come from
// lib/oldschool.ts (xpointLists, xpointListSpend). A deck's points are the sum over its main deck
// and sideboard of copies × points under the list valid at the event date (taxonomy/oldschool/
// points.csv, from its first day, lib/oldschool.ts pointsSince: earlier events are not scored).
import { groupBy } from "./collections";

export const POINT_BUDGET = 10;

/**
 * Whether a deck page scores the deck's X-points: an X-point event's list dated on or after the list's first day
 * (lib/oldschool.ts pointsSince). Without that day (null: the data has none) nothing is scored.
 */
export function scoredUnderList(ruleset: string | null, hasList: boolean, date: string | null, since: string | null): boolean {
  return ruleset === "xpoint" && hasList && since !== null && (date ?? "") >= since;
}

export interface XpointList {
  id: number; // deck id (the deck has a card list)
  url: string | null;
  player: string | null;
  archetype: string | null;
  event_id: number;
  event: string | null;
  date: string;
  rank_text: string | null;
  rank_high: number | null;
}

/** Copies of one pointed card in one deck (main + sideboard). */
export interface XpointSpendRow {
  deck_id: number;
  card: string;
  copies: number;
}

export interface DeckPoints extends XpointList {
  points: number;
  cards: { card: string; copies: number; points: number }[]; // pointed cards, most points first
}

/**
 * One list's points: its pointed cards (copies summed over main deck and sideboard, most points
 * first) and their total. `cards` holds each card's name and copies, a card on both boards twice if
 * need be. The deck page shows it for X-point events ("9 of 10 points").
 */
export function listPoints(cards: { card: string; copies: number }[], points: Map<string, number>): { points: number; cards: DeckPoints["cards"] } {
  const copies = new Map<string, number>();
  for (const c of cards) if (points.get(c.card) && c.copies) copies.set(c.card, (copies.get(c.card) ?? 0) + c.copies);
  const out = [...copies].map(([card, n]) => ({ card, copies: n, points: n * points.get(card)! }));
  out.sort((a, b) => b.points - a.points || a.card.localeCompare(b.card));
  return { points: out.reduce((s, c) => s + c.points, 0), cards: out };
}

/** Points per listed deck, with the pointed cards behind them; most points first, then newest. */
export function deckPoints(lists: XpointList[], spend: XpointSpendRow[], points: Map<string, number>): DeckPoints[] {
  const by = groupBy(spend, (r) => r.deck_id);
  return lists
    .map((d) => ({ ...d, ...listPoints(by.get(d.id) ?? [], points) }))
    .sort((a, b) => b.points - a.points || b.date.localeCompare(a.date) || a.id - b.id);
}
