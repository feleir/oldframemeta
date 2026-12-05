// The Ban watch page's model (app/bans/page.tsx only loads and renders): for each ban-list change, the
// months before and after it to compare, the archetypes it hit (those whose lists played the card),
// and per archetype its share of the field and of the top 8s on each side; for the range on screen,
// the archetypes on top with both shares and their trend. Pure; unit-tested in lib/__tests__/ban-watch.test.ts.
//
// Share of the top 8 ("the winners' metagame", the view ban announcements cite) counts top-8 finishes
// only, MTGO league 5-0 lists left out (they are not placings: lib/finishes.ts isLeague).
import { aidKey } from "./aggregate";
import { addMonths } from "./filters";
import type { Change } from "./meta-overview";
import type { CardArchetypeUse, MonthCount } from "./queries";
import { isSignificant } from "./stats";

/** Months compared on each side of a change (fewer when the data starts or ends sooner). */
export const BAN_WINDOW = 3;
/** An archetype was hit when at least this share of its lists played the card before the change... */
export const HIT_SHARE = 0.5;
/** ...over at least this many lists. */
export const HIT_MIN_LISTS = 10;

/**
 * The months to compare around a change announced on `date` (YYYY-MM-DD): up to `n` whole months before
 * its month and as many after it (the announcement month mixes both, so it is left out), the same length
 * on both sides; null when the data (`first`..`last`) has no whole month on one side.
 */
export function banWindows(date: string, first: string, last: string, n = BAN_WINDOW): { before: [string, string]; after: [string, string] } | null {
  const m = date.slice(0, 7);
  const bTo = addMonths(m, -1);
  const aFrom = addMonths(m, 1);
  if (bTo < first || aFrom > last) return null;
  const monthsBefore = monthsIn(first, bTo);
  const monthsAfter = monthsIn(aFrom, last);
  const len = Math.min(n, monthsBefore, monthsAfter);
  return { before: [addMonths(bTo, -(len - 1)), bTo], after: [aFrom, addMonths(aFrom, len - 1)] };
}

const monthsIn = (a: string, b: string) => {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am) + 1;
};

/** The card's play rate (lists playing it ÷ card lists) over the per-archetype rows of cardArchetypeUse. */
export function playRate(use: CardArchetypeUse[]): { playing: number; lists: number; rate: number | null } {
  const playing = use.reduce((s, u) => s + Number(u.playing), 0);
  const lists = use.reduce((s, u) => s + Number(u.lists), 0);
  return { playing, lists, rate: lists ? playing / lists : null };
}

/** Archetypes the card was a part of before the change: HIT_SHARE+ of HIT_MIN_LISTS+ lists, most played first. */
export function hitArchetypes(before: CardArchetypeUse[], minShare = HIT_SHARE, minLists = HIT_MIN_LISTS): { aid: number; share: number; lists: number }[] {
  return before
    .filter((u) => u.aid !== null && Number(u.lists) >= minLists && Number(u.playing) / Number(u.lists) >= minShare)
    .map((u) => ({ aid: u.aid!, share: Number(u.playing) / Number(u.lists), lists: Number(u.lists) }))
    .sort((a, b) => b.lists * b.share - a.lists * a.share);
}

/** Decks per archetype key, and in all, from field counts (any months). */
export function tally(counts: MonthCount[]): { by: Map<string, number>; total: number } {
  const by = new Map<string, number>();
  let total = 0;
  for (const c of counts) {
    total += Number(c.n);
    by.set(aidKey(c.aid), (by.get(aidKey(c.aid)) ?? 0) + Number(c.n));
  }
  return { by, total };
}

/** One archetype's share in two tallies, with the two-proportion test (the site's Change). */
export function changeOf(key: string, a: ReturnType<typeof tally>, b: ReturnType<typeof tally>): Change {
  const nA = a.by.get(key) ?? 0;
  const nB = b.by.get(key) ?? 0;
  return {
    a: a.total ? nA / a.total : 0,
    b: b.total ? nB / b.total : 0,
    nA,
    nB,
    totalA: a.total,
    totalB: b.total,
    significant: a.total > 0 && b.total > 0 && isSignificant(nA, a.total, nB, b.total),
  };
}

export interface OnTop {
  key: string; // aidKey
  field: Change; // share of the field: the range (b) against the range before (a)
  top8: Change; // share of the top-8 finishes, the same way
}

/**
 * The `n` archetypes with the largest share of the field in the range, each with its share of the field
 * and of the top-8 finishes, now and in the range before (with the two-proportion test). Both shares
 * describe presence; how well an archetype converts is the top-8 rate (lib/conversion.ts), read where
 * the standings are full.
 */
export function onTop(field: MonthCount[], top8: MonthCount[], prevField: MonthCount[], prevTop8: MonthCount[], n = 8): OnTop[] {
  const F = tally(field);
  const T = tally(top8);
  const PF = tally(prevField);
  const PT = tally(prevTop8);
  return [...F.by]
    .filter(([k]) => k !== "null")
    .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))
    .slice(0, n)
    .map(([key]) => ({ key, field: changeOf(key, PF, F), top8: changeOf(key, PT, T) }));
}
