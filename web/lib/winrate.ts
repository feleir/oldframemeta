/**
 * Match win rates from the sources that publish every player's match record: MTGO Challenges (mtgo.com,
 * scraper/mtgo.py) and paper events run on TopDeck.gg (scraper/topdeck.py). Pure helpers; the SQL is
 * lib/queries/winrate.ts. Draws (TopDeck only) are left out: a drawn match adds neither a win nor a loss.
 *
 *   winRate({ wins, losses })      -> the rate with its interval, matches and how it compares with 50%
 *
 * A win rate is match wins ÷ (wins + losses). Byes are in neither source's records (every win there
 * has an opponent's loss), so they never count; playoff (top-cut) matches do, on both platforms. Under MIN_MATCHES matches a rate
 * is shown greyed, as too few to read.
 */

import { wilson } from "./conversion";

export const MIN_MATCHES = 40;

export interface MatchRecord {
  wins: number;
  losses: number;
}

export interface WinRate extends MatchRecord {
  matches: number;
  p: number; // 0..1
  lo: number; // 95% interval
  hi: number;
  enough: boolean; // at least MIN_MATCHES matches
  vs50: "above" | "below" | "even"; // the interval lies above 50%, below it, or includes it
}

export function winRate(r: MatchRecord): WinRate {
  const matches = r.wins + r.losses;
  const [lo, hi] = wilson(r.wins, matches); // lib/conversion.ts, as the top-8 rates
  const p = matches ? r.wins / matches : 0;
  return { ...r, matches, p, lo, hi, enough: matches >= MIN_MATCHES, vs50: lo > 0.5 ? "above" : hi < 0.5 ? "below" : "even" };
}

/** "54.2%" (one decimal), the way win rates are written on the site. */
export const ratePct = (p: number) => `${(100 * p).toFixed(1)}%`;

/** "49.1–59.2%": the interval (`digits` decimals; the Archetypes table uses whole points, "49–59%"). */
export const rateRange = (w: Pick<WinRate, "lo" | "hi">, digits = 1) => `${(100 * w.lo).toFixed(digits)}–${(100 * w.hi).toFixed(digits)}%`;

/** How a win rate compares with 50%, in words. */
export function vs50Words(w: WinRate): string {
  if (!w.enough) return `too few matches to tell (under ${MIN_MATCHES})`;
  return w.vs50 === "above" ? "above 50% beyond chance" : w.vs50 === "below" ? "below 50% beyond chance" : "not distinguishable from 50%";
}
