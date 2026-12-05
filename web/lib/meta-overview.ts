// Pure computations for the meta overview (home) and trends pages (no SQL here): archetype extras,
// share changes and their significance, movers, monthly shares and the home page's answer sentence.
import { aidKey, median, type Meta, type MetaRow } from "./aggregate";
import { isBasicName } from "./cards";
import { groupBy } from "./collections";
import { addMonths, monthsBetween } from "./filters";
import { pct } from "./format";
import type { Archetype, ArchetypeCardTotal, ArchetypeExtraRow, DeckPrice, MonthCount } from "./queries";
import { isSignificant } from "./stats";

const WUBRG = ["W", "U", "B", "R", "G"];
/** Colours with `min`+ copies of non-land cards (average copies per list): the colours a deck is built on, not its splashes. */
export function heavyColors(cards: { colors: string | null; type_line: string | null; copies: number }[], min = 4): string {
  const weight = new Map<string, number>();
  for (const c of cards) {
    if (/\bLand\b/.test(c.type_line ?? "")) continue;
    for (const col of c.colors ?? "") weight.set(col, (weight.get(col) ?? 0) + c.copies);
  }
  return WUBRG.filter((c) => (weight.get(c) ?? 0) >= min).join("");
}

/** Scryfall art crop for a card image URL (…/normal/… → …/art_crop/…). */
export function artCrop(url: string | null | undefined): string | null {
  return url ? url.replace(/\/(small|normal|large|png)\//, "/art_crop/") : null;
}

export interface ArchetypeExtras {
  lists: number; // card lists in the range
  medianPrice: number | null; // cheapest printings
  signature: { name: string; art: string | null } | null;
  colors: string; // e.g. "WG"
}

/**
 * Per archetype: signature card (main-deck inclusion in the archetype minus inclusion in the whole
 * field; equal scores: more main-deck lists, then the name, as lib/queries/meta.ts archetypeExtraRows), colour pips and median list price (cost drivers: lib/queries.ts archetypeCostDrivers). Colours: `inclusion` (Premodern) takes the colours of non-land cards
 * in 40%+ of its lists; `copies` (Old School, where most decks splash a colour for one restricted
 * card) the colours with 4+ main-deck copies of non-land cards per list (heavyColors). lib/formats.ts colorRule
 * says which a format uses.
 */
export function archetypeExtras(
  totals: ArchetypeCardTotal[],
  prices: DeckPrice[],
  colorRule: "inclusion" | "copies" = "inclusion",
): Map<string, ArchetypeExtras> {
  const priceBy = groupBy(prices, (p) => aidKey(p.aid), (p) => p.price);
  const lists = new Map([...priceBy].map(([k, ps]) => [k, ps.length]));
  const totalLists = prices.length || 1;
  const fieldMain = new Map<string, number>();
  for (const t of totals) fieldMain.set(t.oracle_id, (fieldMain.get(t.oracle_id) ?? 0) + t.main);

  const byAid = groupBy(totals, (t) => aidKey(t.aid));
  const out = new Map<string, ArchetypeExtras>();
  for (const [k, rows] of byAid) {
    const n = lists.get(k) ?? 0;
    if (!n) continue;
    let sig: ArchetypeCardTotal | null = null;
    let sigScore = -Infinity;
    const colors = new Set<string>();
    for (const r of rows) {
      const incl = r.main / n;
      if (!isBasicName(r.name) && r.main > 0) {
        const score = incl - (fieldMain.get(r.oracle_id) ?? 0) / totalLists;
        if (score > sigScore || (score === sigScore && sig && (r.main > sig.main || (r.main === sig.main && r.name < sig.name)))) {
          sig = r;
          sigScore = score;
        }
      }
      if (incl >= 0.4 && r.colors && !(r.type_line ?? "").includes("Land")) for (const c of r.colors) colors.add(c);
    }
    out.set(k, {
      lists: n,
      medianPrice: median(priceBy.get(k) ?? []),
      signature: sig ? { name: sig.name, art: artCrop(sig.image_normal) } : null,
      colors:
        colorRule === "copies"
          ? heavyColors(rows.map((r) => ({ colors: r.colors, type_line: r.type_line, copies: (r.main_copies ?? 0) / n })))
          : ["W", "U", "B", "R", "G"].filter((c) => colors.has(c)).join(""),
    });
  }
  return out;
}

/** archetypeExtras from its per-archetype figures worked out in SQL (lib/queries.ts archetypeExtraRows). */
export function extrasFrom(rows: ArchetypeExtraRow[], colorRule: "inclusion" | "copies" = "inclusion"): Map<string, ArchetypeExtras> {
  const out = new Map<string, ArchetypeExtras>();
  for (const r of rows) {
    const colors = (colorRule === "copies" ? r.heavy : r.colors) ?? "";
    out.set(aidKey(r.aid), {
      lists: r.lists,
      medianPrice: (r.med_lo + r.med_hi) / 2, // the middle price, or the mean of the two middle ones (aggregate.ts median)
      signature: r.sig_name ? { name: r.sig_name, art: artCrop(r.sig_image) } : null,
      colors: ["W", "U", "B", "R", "G"].filter((c) => colors.includes(c)).join(""),
    });
  }
  return out;
}

export interface Change {
  a: number; // share in the previous range (0..1)
  b: number; // share in the current range
  nA: number;
  nB: number;
  totalA: number;
  totalB: number;
  significant: boolean; // two-proportion z-test, 95%
}

/** Share change per archetype between two sets of counts, with a significance flag. */
export function shareChanges(prev: MonthCount[], cur: MonthCount[]): Map<string, Change> {
  const sum = (cs: MonthCount[]) => {
    const by = new Map<string, number>();
    let total = 0;
    for (const c of cs) {
      total += c.n;
      by.set(aidKey(c.aid), (by.get(aidKey(c.aid)) ?? 0) + c.n);
    }
    return { by, total };
  };
  const A = sum(prev);
  const B = sum(cur);
  const out = new Map<string, Change>();
  for (const k of new Set([...A.by.keys(), ...B.by.keys()])) {
    const nA = A.by.get(k) ?? 0;
    const nB = B.by.get(k) ?? 0;
    out.set(k, {
      a: A.total ? nA / A.total : 0,
      b: B.total ? nB / B.total : 0,
      nA,
      nB,
      totalA: A.total,
      totalB: B.total,
      significant: A.total > 0 && B.total > 0 && isSignificant(nA, A.total, nB, B.total),
    });
  }
  return out;
}

/** An archetype of the range, ranked by share (lib/ranked-archetypes.ts), with its change and extras. */
export interface RankedArchetype {
  row: MetaRow; // the meta row (buildMeta)
  arch: Archetype;
  share: number; // 0..1
  decks: number;
  change: Change | undefined; // undefined: no previous range, or no decks in it
  extras: ArchetypeExtras | undefined;
}

/** The meta's classified rows (unclassified decks left out), in share order, joined to their change and extras by aidKey. */
export function rankArchetypes(meta: Meta, changes: Map<string, Change>, extras: Map<string, ArchetypeExtras>): RankedArchetype[] {
  return meta.rows
    .filter((r) => r.arch.id !== null)
    .map((r) => ({ row: r, arch: r.arch, share: r.share, decks: r.decks, change: changes.get(aidKey(r.arch.id)), extras: extras.get(aidKey(r.arch.id)) }));
}

/** The range of the same length just before [from, to], clipped to the data; null when there is none. */
export function previousRange(from: string, to: string, first: string): [string, string] | null {
  const len = monthsBetween(from, to).length;
  const pTo = addMonths(from, -1);
  if (pTo < first) return null;
  const pFrom = addMonths(from, -len) < first ? first : addMonths(from, -len);
  return [pFrom, pTo];
}

/**
 * The range a change is shown against: previousRange, or null when the data clips it to under half the range's
 * length (12 months against the one month the data has before them read as trends but are mostly a ban's effect).
 * The window tables still cover every previousRange (lib/filter-chips.ts presetWindows).
 */
export function comparisonRange(from: string, to: string, first: string): [string, string] | null {
  const prev = previousRange(from, to, first);
  if (!prev) return null;
  return 2 * monthsBetween(prev[0], prev[1]).length >= monthsBetween(from, to).length ? prev : null;
}

/** Number of leading rows (sorted by share) that together reach half of all decks. */
export function halfMetaCount(shares: number[]): number {
  let s = 0;
  for (let i = 0; i < shares.length; i++) {
    s += shares[i];
    if (s >= 0.5) return i + 1;
  }
  return shares.length;
}

// --- home page: movers, sparklines and the answer sentence ------------------------------------

/** An archetype as the home page ranks it: name, share of the range, change since the previous range. */
export interface RankedShare {
  name: string;
  share: number; // 0..1
  change?: Change | null; // undefined / null: no previous range, or no decks in either
}

/** Decks across both ranges before a move is listed or named in the sentence. */
export const MIN_MOVE_DECKS = 40;
/** Under this many decks the headline names no leader: shares of a handful of decks say little. */
export const MIN_RANK_DECKS = 20;

const delta = (r: { change: Change }) => r.change.b - r.change.a;
const moved = (r: RankedShare, floor: number): r is RankedShare & { change: Change } =>
  !!r.change && r.change.nA + r.change.nB >= floor;

type Moved<T> = T & { change: Change };

export interface Movers<T> {
  rising: Moved<T>[]; // significant rises, largest first
  falling: Moved<T>[]; // significant falls, largest first
  /** The rise in `rising` that is under the deck floor (`rising` is then just it), or null. */
  fewDecks: Moved<T> | null;
  /** Nothing moved beyond normal variation: the largest moves anyway (floor+ decks), for a separate subgroup. */
  steady: Moved<T>[];
}

/**
 * The moves the home page names, one selection for its headline (heroSentence) and its Rising and falling
 * list, so the two cannot disagree. Before 18 Nov 2026 the list took the largest moves significant or not
 * (Burn +0.6, grey, under Rising) while the headline took significant ones only, and named a significant rise
 * under the floor that the list left out (Old School: "Mardu is rising" with no Mardu below).
 * - rising / falling: significant moves among archetypes with `floor`+ decks across both ranges.
 * - fewDecks: no such move either way, but a significant rise under the floor: it is the one rise ("on few decks").
 * - steady: nothing significant at all: the `n` largest moves within normal variation, shown apart as such.
 * Lists are cut to `n`.
 */
export function moverLists<T extends RankedShare>(rows: T[], n = 3, floor = MIN_MOVE_DECKS): Movers<T> {
  const changed = rows.filter((r): r is Moved<T> => !!r.change && r.change.b !== r.change.a);
  const significant = changed.filter((r) => r.change.significant);
  const eligible = significant.filter((r) => moved(r, floor));
  const by = (dir: 1 | -1) => (x: Moved<T>, y: Moved<T>) => dir * (delta(y) - delta(x));
  const rising = eligible.filter((r) => delta(r) > 0).sort(by(1));
  const falling = eligible.filter((r) => delta(r) < 0).sort(by(-1));
  const fewDecks =
    rising.length || falling.length ? null : (significant.filter((r) => !moved(r, floor) && delta(r) > 0).sort(by(1))[0] ?? null);
  const steady =
    rising.length || falling.length || fewDecks
      ? []
      : changed.filter((r) => !r.change.significant && moved(r, floor)).sort((x, y) => Math.abs(delta(y)) - Math.abs(delta(x)));
  return {
    rising: (fewDecks ? [fewDecks] : rising).slice(0, n),
    falling: falling.slice(0, n),
    fewDecks,
    steady: steady.slice(0, n),
  };
}

/**
 * Monthly share per archetype key (`aidKey`) over `months`, from field counts: its decks / all
 * decks that month; null for a month with no decks at all (a gap in the line, not a fake zero).
 */
export function monthlyShares(counts: MonthCount[], months: string[], keys: string[]): Map<string, (number | null)[]> {
  const idx = new Map(months.map((m, i) => [m, i]));
  const totals = months.map(() => 0);
  const by = new Map(keys.map((k) => [k, months.map(() => 0)]));
  for (const c of counts) {
    const i = idx.get(c.month);
    if (i === undefined) continue;
    totals[i] += c.n;
    const own = by.get(aidKey(c.aid));
    if (own) own[i] += c.n;
  }
  return new Map([...by].map(([k, ns]) => [k, ns.map((n, i) => (totals[i] ? n / totals[i] : null))]));
}

export interface HeroInput {
  total: number; // decks in the range (classified or not)
  rows: RankedShare[]; // classified archetypes, by share (largest first)
  prevLabel: string | null; // the previous range ("May–Jul 2026"); null when the data starts in this range
  dataStart: string; // first month with data ("Nov 2025"), for the no-previous-range wording
  floor?: number; // decks across both ranges for a move to be named (MIN_MOVE_DECKS)
}

export interface Hero {
  headline: string; // the answer in one sentence (the page's h1)
  lead: string; // one or two sentences under it
  riser: RankedShare | null; // largest significant rise named in the sentence
  faller: RankedShare | null; // largest significant fall
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const countWord = (n: number) => WORDS[n] ?? n.toLocaleString("en");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The home page's answer, from the data. One set of rules for Premodern and Old School, any range,
 * any filter; it names no prices, so the currency never changes it.
 * - No decks: says so and suggests a wider filter. Decks but no archetypes: says so.
 * - The leader and its share ("Stiflenought leads at 9.1%"); two archetypes at the same rounded
 *   share "share the lead".
 * - The largest significant rise and fall among archetypes with `floor`+ decks across both ranges:
 *   "…, but Terrageddon is the deck on the rise"; "…, up 1.7 points since May–Jul 2026" when the
 *   leader is the riser; "… still leads at 9.1%, but its share is falling"; "…, while Zoo is falling".
 * - No such move: "…, and no deck is clearly rising", with the floor spelled out in the lead.
 * - No previous range (the range starts with the data): no change claims at all.
 * The lead says how many archetypes make up half of the decks, then the moves with both shares,
 * qualified with the floor when a smaller archetype moved more.
 */
export function heroSentence({ total, rows, prevLabel, dataStart, floor = MIN_MOVE_DECKS }: HeroInput): Hero {
  const none = { riser: null, faller: null };
  const decks = `${total.toLocaleString("en")} ${total === 1 ? "deck" : "decks"}`;
  if (total === 0) return { headline: "No decks match these filters.", lead: "Try a longer range or fewer filters.", ...none };
  if (!rows.length) return { headline: "None of these decks has an archetype yet.", lead: `The ${decks} in this range are all unclassified.`, ...none };
  if (total < MIN_RANK_DECKS) {
    return {
      headline: `Only ${decks} ${total === 1 ? "matches" : "match"} these filters.`,
      lead: "Too few to say what is winning; the table lists them. Try a longer range or fewer filters.",
      ...none,
    };
  }

  const top = rows[0];
  const tied = rows[1] && pct(rows[1].share) === pct(top.share) ? rows[1] : null;
  const leaders: RankedShare[] = tied ? [top, tied] : [top];
  const leadText = tied ? `${top.name} and ${tied.name} share the lead at ${pct(top.share)}` : `${top.name} leads at ${pct(top.share)}`;
  const half = halfMetaCount(rows.map((r) => r.share));
  const halfText =
    rows.length === 1
      ? `${top.name} is the only archetype in this range.`
      : `${cap(countWord(half))} ${half === 1 ? "archetype makes" : "archetypes make"} up half of the ${decks}.`;

  if (!prevLabel) {
    return { headline: `${leadText}.`, lead: `${halfText} The data starts in ${dataStart}, so there is no earlier range to compare with.`, ...none };
  }

  const significant = rows.filter((r): r is RankedShare & { change: Change } => !!r.change?.significant && r.change.b !== r.change.a);
  // The same selection as the Rising and falling list (moverLists).
  const m = moverLists(rows, 1, floor);
  const riser = m.fewDecks ? null : (m.rising[0] ?? null);
  const faller = m.falling[0] ?? null;
  const isLeader = (r: RankedShare | null) => !!r && leaders.includes(r);

  // A significant rise below the deck floor: the table marks it, so the headline must not deny it.
  const smallRiser = m.fewDecks;

  let headline: string;
  if (riser && !isLeader(riser)) headline = `${leadText}, but ${riser.name} is the deck on the rise.`;
  else if (riser && tied) headline = `${leadText}; ${riser.name} is the one rising.`;
  else if (riser) headline = `${leadText}, up ${(100 * delta(riser)).toFixed(1)} points since ${prevLabel}.`;
  else if (faller && isLeader(faller))
    headline = tied ? `${leadText}; ${faller.name} is falling.` : `${top.name} still leads at ${pct(top.share)}, but its share is falling.`;
  else if (faller) headline = `${leadText}, while ${faller.name} is falling.`;
  else if (smallRiser) headline = `${leadText}; ${smallRiser.name} is rising, on few decks.`;
  else headline = `${leadText}, and no deck is clearly rising.`;

  const biggest = Math.max(0, ...[riser, faller].map((r) => (r ? Math.abs(delta(r)) : 0)));
  const smallerMovedMore = significant.some((r) => !moved(r, floor) && Math.abs(delta(r)) > biggest);
  const rose = riser && `${riser.name} rose from ${pct(riser.change.a)} to ${pct(riser.change.b)}`;
  const fell = faller && `${faller.name} fell from ${pct(faller.change.a)} to ${pct(faller.change.b)}`;
  const moves = [rose, fell].filter(Boolean).join(" and ");
  const movesText = moves
    ? `Since ${prevLabel}, ${moves}${smallerMovedMore ? `, the biggest ${rose && fell ? "moves" : "move"} among archetypes with ${floor}+ decks` : ""}.`
    : smallRiser
      ? `Since ${prevLabel}, ${smallRiser.name} rose from ${pct(smallRiser.change.a)} to ${pct(smallRiser.change.b)}, on ${smallRiser.change.nA + smallRiser.change.nB} decks.`
      : `No archetype with ${floor}+ decks in the two ranges moved beyond normal variation since ${prevLabel}.`;
  return { headline, lead: `${halfText} ${movesText}`, riser, faller };
}
