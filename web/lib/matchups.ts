/**
 * Matchups: one archetype's match record against another, from events that publish their round pairings
 * (TopDeck.gg: scraper/topdeck.py, table `matches`). Pure helpers; the SQL is lib/queries/matchups.ts and
 * /methodology#matchups explains it.
 *
 *   matchupMatrix(rows)          -> the TOP_N archetypes by matches and every cell between them
 *   matchupsOf(rows, aid)        -> one archetype's cells, best and worst first (the archetype pages)
 *
 * A cell is the row archetype's match wins ÷ (wins + losses) against the column archetype, with a 95% Wilson
 * interval (lib/conversion.ts), as the win rates (lib/winrate.ts). Draws are left out of the rate, as
 * there; top-cut matches count like Swiss ones. Under MIN_CELL decided matches a cell is greyed with its
 * n only. A mirror (an archetype against itself) is always one win and one loss for the archetype: shown
 * as a mirror, with its count, never as a rate.
 */

import { wilson } from "./conversion";

/** Under this many decided matches a cell shows only its count, greyed. */
export const MIN_CELL = 10;
/** Archetypes in the matrix: the most matches in the range. */
export const TOP_N = 10;

/** The row archetype's record against the column archetype (each match counted once from each side). */
export interface PairRecord {
  a: number;
  b: number;
  wins: number;
  losses: number;
  draws: number;
}

export interface Cell {
  a: number;
  b: number;
  wins: number;
  losses: number;
  draws: number;
  matches: number; // decided matches (wins + losses): what the rate rests on; a mirror: every mirror match, drawn ones too
  p: number; // 0..1
  lo: number; // 95% Wilson interval
  hi: number;
  enough: boolean; // matches >= MIN_CELL
  mirror: boolean;
}

export function cellOf(r: PairRecord, minCell = MIN_CELL): Cell {
  const wins = Number(r.wins);
  const losses = Number(r.losses);
  const draws = Number(r.draws);
  const mirror = r.a === r.b;
  // A mirror match is one win and one loss of the same archetype, a drawn one two draws: count each once.
  const matches = mirror ? wins + draws / 2 : wins + losses;
  const [lo, hi] = wilson(wins, wins + losses);
  const p = wins + losses ? wins / (wins + losses) : 0;
  return { a: r.a, b: r.b, wins, losses, draws: mirror ? draws / 2 : draws, matches, p, lo, hi, enough: !mirror && matches >= minCell, mirror };
}

const key = (a: number, b: number) => `${a}:${b}`;

export interface Matrix {
  order: number[]; // archetype ids, most matches first
  matches: Map<number, number>; // per archetype in `order`: its matches with a known opponent (mirrors once, draws included)
  cell: (a: number, b: number) => Cell | undefined;
  total: number; // matches between two known archetypes in the range (each counted once)
}

/** Matches an archetype played against a known archetype (mirrors once, draws included). */
function matchesBy(cells: Cell[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const c of cells) out.set(c.a, (out.get(c.a) ?? 0) + c.matches + (c.mirror ? 0 : c.draws));
  return out;
}

/** The TOP_N archetypes by matches and the cells between them. */
export function matrix(rows: PairRecord[], n = TOP_N, minCell = MIN_CELL): Matrix {
  const cells = rows.map((r) => cellOf(r, minCell));
  const by = new Map(cells.map((c) => [key(c.a, c.b), c]));
  const totals = matchesBy(cells);
  const order = [...totals].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, n).map(([a]) => a);
  // Each non-mirror match appears in two cells (a vs b, b vs a), a mirror in one.
  const total = cells.reduce((s, c) => s + (c.mirror ? c.matches : (c.matches + c.draws) / 2), 0);
  return {
    order,
    matches: new Map(order.map((a) => [a, totals.get(a) ?? 0])),
    cell: (a, b) => by.get(key(a, b)),
    total: Math.round(total),
  };
}

/** One archetype's matchups with enough matches, best rate first; and its mirror cell, if any. */
export function matchupsOf(rows: PairRecord[], aid: number, minCell = MIN_CELL): { cells: Cell[]; mirror: Cell | null; thin: number } {
  const mine = rows.filter((r) => r.a === aid).map((r) => cellOf(r, minCell));
  const cells = mine.filter((c) => c.enough).sort((x, y) => y.p - x.p || y.matches - x.matches);
  return { cells, mirror: mine.find((c) => c.mirror) ?? null, thin: mine.filter((c) => !c.mirror && !c.enough).reduce((s, c) => s + c.matches, 0) };
}

/** "62%" (whole points: the cells are small). */
export const cellPct = (p: number) => `${Math.round(100 * p)}%`;
/** "48–74%". */
export const cellRange = (c: Pick<Cell, "lo" | "hi">) => `${Math.round(100 * c.lo)}–${Math.round(100 * c.hi)}%`;
