// The deck builder's Stats tab (components/build/DeckStats.tsx): numbers about the list being edited, worked out in
// the browser from the lines and what is known of each card, with no archetype needed. Pure; tested in
// lib/__tests__/deck-stats.test.ts.
//
//   const s = deckStats(lines, cards);   s.types · s.avgMv · s.curve · s.colours · s.hand · s.draws · s.price
//
// The odds are the hypergeometric distribution (drawing without replacement from the main deck): the lands in an
// opening hand of 7, and the chance to see at least one copy of a card run as a 4-, 3-, 2- or 1-of by turn 1–4,
// on the play (7 cards on turn 1, one more each turn) and on the draw (8 on turn 1). No mulligans, no card draw:
// the plain odds that deck-building guides quote. Colours: the coloured symbols the spells' costs carry
// (lib/mana.ts pips, × copies) beside the lands that make each colour (lib/mana.ts sources, lands only).
import type { Board } from "./cards";
import { GROUPS, groupOf, type Group } from "./decklist";
import { COLOURS, curve, isLand, pips, sources, type Colour } from "./mana";

/** What the stats read of a line and its card (lib/builder.ts Line and CardData fit). */
export interface StatLine {
  key: string;
  name: string;
  board: Board;
  qty: number;
}
export interface StatCard {
  type_line: string | null;
  mana_cost: string | null;
  cmc: number | null;
  price: number | null;
}

/** Ways to choose k of n (as a float; exact enough for decks of a few hundred cards). */
export function choose(n: number, k: number): number {
  if (k < 0 || k > n || n < 0) return 0;
  const kk = Math.min(k, n - k);
  let r = 1;
  for (let i = 1; i <= kk; i++) r = (r * (n - kk + i)) / i;
  return r;
}

/** P(exactly k hits) drawing `draws` cards from `deck` cards of which `hits` are hits. */
export function hypergeom(deck: number, hits: number, draws: number, k: number): number {
  const n = Math.min(draws, deck);
  const total = choose(deck, n);
  return total ? (choose(hits, k) * choose(deck - hits, n - k)) / total : 0;
}

/** P(at least one hit) in `draws` cards: 1 − P(none). */
export function atLeastOne(deck: number, hits: number, draws: number): number {
  if (hits <= 0 || deck <= 0) return 0;
  return 1 - hypergeom(deck, Math.min(hits, deck), draws, 0);
}

export const HAND = 7;
export const TURNS = [1, 2, 3, 4];
export const COPIES = [4, 3, 2, 1];

/**
 * The columns of the opening-hand table: 0 to 5 lands, then 6 or 7 together. Each count of a keepable or a
 * mulligan hand gets its own column (4 and 5 lands read very differently); 6+ is rare enough to share one.
 */
export const LAND_COUNTS = ["0", "1", "2", "3", "4", "5", "6+"];

/** Chance of 0, 1, 2, 3, 4, 5 and 6+ lands in an opening hand of 7 (LAND_COUNTS). */
export function landsInHand(deck: number, lands: number): number[] {
  const p = [0, 1, 2, 3, 4, 5].map((k) => hypergeom(deck, lands, HAND, k));
  return [...p, Math.max(0, 1 - p.reduce((a, b) => a + b, 0))];
}

/** Cards seen by a turn: 7 on turn 1 on the play, one more each turn; one more on the draw. */
export const seenBy = (turn: number, onDraw: boolean) => HAND + turn - 1 + (onDraw ? 1 : 0);

/** For a 4-, 3-, 2- and 1-of: the chance to have seen at least one copy by turn 1–4 (rows by COPIES, columns by TURNS). */
export function drawOdds(deck: number, onDraw: boolean): { copies: number; p: number[] }[] {
  return COPIES.map((copies) => ({ copies, p: TURNS.map((t) => atLeastOne(deck, copies, seenBy(t, onDraw))) }));
}

export interface ColourStat {
  colour: Colour;
  pips: number; // coloured symbols of this colour in the spells' costs, × copies
  share: number; // of all coloured symbols
  lands: number; // land copies that make this colour
}

export interface DeckStats {
  main: number;
  side: number;
  types: { group: Group; count: number }[]; // main deck by type (lib/decklist.ts groups), groups with cards only
  lands: number;
  spells: number;
  avgMv: number | null; // non-land main-deck cards with a known mana value, copies counted
  unknownMv: number; // non-land copies whose mana value is not known yet
  curve: number[]; // lib/mana.ts curve
  colours: ColourStat[]; // colours the spells ask for (else, without spells, the lands make), WUBRG order
  hand: number[] | null; // landsInHand; null without a main deck
  draws: { play: { copies: number; p: number[] }[]; draw: { copies: number; p: number[] }[] } | null;
  price: { main: number; side: number; unpriced: number }; // cheapest printings, copies counted; unpriced lines counted as 0
}

/** Every number of the Stats tab for a list (lines at 0 copies are left out). */
export function deckStats(lines: StatLine[], cards: Map<string, StatCard>): DeckStats {
  const with_ = (b: Board) =>
    lines
      .filter((l) => l.board === b && l.qty > 0)
      .map((l) => {
        const c = cards.get(l.key);
        return { name: l.name, qty: l.qty, type_line: c?.type_line ?? null, mana_cost: c?.mana_cost ?? null, cmc: c?.cmc ?? null, price: c?.price ?? null };
      });
  const main = with_("main");
  const side = with_("side");
  const sum = (xs: { qty: number }[]) => xs.reduce((a, x) => a + x.qty, 0);
  const total = sum(main);
  const landCards = main.filter((c) => isLand(c));
  const spellCards = main.filter((c) => !isLand(c));
  const lands = sum(landCards);
  const known = spellCards.filter((c) => c.cmc !== null);
  const knownN = sum(known);
  const types = GROUPS.map((group) => ({ group, count: sum(main.filter((c) => groupOf(c.type_line) === group)) })).filter((t) => t.count > 0);

  const pipBy = { W: 0, U: 0, B: 0, R: 0, G: 0 } as Record<Colour, number>;
  for (const c of spellCards) for (const [col, n] of Object.entries(pips(c.mana_cost)) as [Colour, number][]) pipBy[col] += n * c.qty;
  const pipTotal = COLOURS.reduce((a, c) => a + pipBy[c], 0);
  const landBy = sources(landCards).by;
  // The colours the spells ask for (a fetch land's second colour means nothing to mono-red); without spells, the lands' colours.
  const colours = COLOURS.filter((c) => (pipTotal ? pipBy[c] > 0 : landBy[c] > 0)).map((colour) => ({
    colour,
    pips: pipBy[colour],
    share: pipTotal ? pipBy[colour] / pipTotal : 0,
    lands: landBy[colour],
  }));

  const price = { main: 0, side: 0, unpriced: 0 };
  for (const [b, cs] of [
    ["main", main],
    ["side", side],
  ] as const)
    for (const c of cs) {
      if (c.price === null) price.unpriced++;
      else price[b] += c.price * c.qty;
    }

  return {
    main: total,
    side: sum(side),
    types,
    lands,
    spells: total - lands,
    avgMv: knownN ? known.reduce((a, c) => a + c.cmc! * c.qty, 0) / knownN : null,
    unknownMv: sum(spellCards) - knownN,
    curve: curve(main),
    colours,
    hand: total ? landsInHand(total, lands) : null,
    draws: total ? { play: drawOdds(total, false), draw: drawOdds(total, true) } : null,
    price,
  };
}
