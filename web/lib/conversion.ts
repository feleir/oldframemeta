// Top-8 conversion: of an archetype's entries at events where the site has (nearly) every deck, the
// share that made the top 8, with a Wilson score interval. Pure; unit-tested in
// lib/__tests__/conversion.test.ts. The SQL that picks the events and counts the entries is
// lib/queries/meta.ts conversionCounts (its thresholds are the ones below); /methodology#conversion
// explains it.
//
// Why only those events: most events publish only their top 8, so top-8 finishes ÷ reported decks is
// close to 1 for everyone and says nothing. Where the standings are (nearly) complete, every entry is
// in the denominator. MTGO leagues have no standings (5-0 lists numbered 1–8 "of 16") and never count.
//
// The test is fixed once per tournament (an event and its twins), over all its field decks. The thresholds' twins are
// scraper/metasql.py CONV_MIN_PLAYERS, CONV_COVERAGE and CONV_MAX_TOP8, which its conv_cte reads to build agg_field.conv
// and agg_events.conv (scraper/tests/test_metasql_tables.py checks).
import { aidKey } from "./aggregate";

/** An event qualifies with at least this many players (a top 8 is then at most half the room)... */
export const CONV_MIN_PLAYERS = 16;
/** ...and field decks recorded for at least this share of its players (the rest are missing below the top 8). */
export const CONV_COVERAGE = 0.8;
/** ...and at most this many top-8 finishes (8, plus one for a tie or a deck reported twice). */
export const CONV_MAX_TOP8 = 9;
/** Under this many entries an archetype's rate is not shown as a figure (greyed, with the n). */
export const CONV_MIN_ENTRIES = 20;

/**
 * Wilson score interval for k successes in n trials at `z` (1.96 = 95%), as [low, high] in 0..1;
 * [0, 1] for n = 0. Unlike the normal approximation it stays inside 0..1 and behaves at small n and
 * at rates near 0 or 1 (a 0-of-12 archetype gets [0, 0.24], not [0, 0]).
 */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (!(n > 0)) return [0, 1];
  const p = Math.min(1, Math.max(0, k / n));
  const z2 = z * z;
  const den = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
  // Exact at the ends (k = 0 or k = n) despite floating point.
  return [k <= 0 ? 0 : Math.max(0, centre - half), k >= n ? 1 : Math.min(1, centre + half)];
}

/** Per archetype: entries and top-8 finishes at the qualifying events (lib/queries/meta.ts conversionCounts). */
export interface ConversionCount {
  aid: number | null;
  entries: number;
  top8: number;
}

export interface Conversion {
  entries: number; // the archetype's decks at the qualifying events
  top8: number; // of those, top-8 finishes
  rate: number; // top8 / entries
  lo: number; // Wilson 95% interval
  hi: number;
  /** Compared with the field's rate at the same events: "above" / "below" when the interval leaves it out. */
  vsField: "above" | "below" | "within";
  enough: boolean; // entries >= CONV_MIN_ENTRIES: shown as a figure, else greyed
}

export interface Conversions {
  events: number; // qualifying events
  entries: number; // all their field decks
  top8: number;
  rate: number | null; // the field's rate (the baseline: about 8 / players, a little higher where decks are missing)
  by: Map<string, Conversion>; // aidKey → its conversion
}

/** One archetype's conversion against the field's rate. */
export function conversionOf(top8: number, entries: number, fieldRate: number | null, minEntries = CONV_MIN_ENTRIES): Conversion {
  const [lo, hi] = wilson(top8, entries);
  const rate = entries ? top8 / entries : 0;
  const vsField = fieldRate === null || !entries ? "within" : lo > fieldRate ? "above" : hi < fieldRate ? "below" : "within";
  return { entries, top8, rate, lo, hi, vsField, enough: entries >= minEntries };
}

/** Conversions per archetype from the per-archetype counts and the number of qualifying events. */
export function conversions(rows: ConversionCount[], events: number, minEntries = CONV_MIN_ENTRIES): Conversions {
  const entries = rows.reduce((s, r) => s + Number(r.entries), 0);
  const top8 = rows.reduce((s, r) => s + Number(r.top8), 0);
  const rate = entries ? top8 / entries : null;
  const by = new Map<string, Conversion>();
  for (const r of rows) by.set(aidKey(r.aid), conversionOf(Number(r.top8), Number(r.entries), rate, minEntries));
  return { events, entries, top8, rate, by };
}

/** "24%" style figure with its interval in points around it, e.g. "17–31%". */
export function intervalText(c: Pick<Conversion, "lo" | "hi">): string {
  return `${Math.round(100 * c.lo)}–${Math.round(100 * c.hi)}%`;
}
