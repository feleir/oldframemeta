// Pure computations for the archetype page: the deck-evolution table, "What changed" stories,
// month-over-month list changes, cost to build, the typical list and per-list summaries.
// No SQL here; inputs come from queries.ts.
import { cardCounts, median } from "./aggregate";
import { cardKeyOf, isBasicName, type Board } from "./cards";
import { quantile } from "./prices";
import { MAIN_MIN } from "./rulesets";
import type { CardCount, CostCard, ListCardRow } from "./queries";
import { addMonths, monthsBetween, type Filters } from "./filters";
import type { Gran } from "./periods";
import { isSignificant } from "./stats";

// Basic lands only track a deck's colours, so trend views (evolution table, What changed,
// average-list diffs) leave them out (lib/cards.ts isBasicName). Deck lists and the typical list keep them.

// --- thresholds (shown in the UI copy, keep them in one place) -------------------------------

export const EVO = {
  /** Months with fewer lists than this are dimmed and ignored when grouping rows / writing stories. */
  minLists: 20,
  /** n under each month is dimmed below this. */
  dimLists: 50,
  /** Moving: its highest and lowest reliable month are at least this many points apart (max − min; not the first → last change). */
  moving: 20,
  /** Core: in at least this share of lists every reliable month. */
  core: 84,
  /** Rows shown at all: reached this share in some reliable month. */
  shown: 15,
  /** First → last change below this is shown as flat (■). */
  flat: 5,
  /** Periods with fewer lists than this show no percentages (hatched cells): 1 of 2 lists is not 50%. */
  thinLists: 5,
};

/**
 * Per-granularity thresholds for the table and for "What changed". Months and weeks (Premodern,
 * 20+ lists a month for the big archetypes) read every reliable period on its own, and the compared
 * periods must differ as the evolution table tests them (STORY_Z, 95%).
 * Old School has 1–15 lists a quarter, so a quarter story compares three blocks of quarters that
 * hold about a third of the lists each (early, middle, late), and years are read one by one; both
 * need the compared points to differ beyond chance (`z`, two-proportion test on the pooled lists;
 * a peak picked among the points needs `zPicked`), so the size thresholds can be lower.
 * Calibrated on the real Old School lists (Oct 2026 data): with each archetype's list dates
 * shuffled, which leaves only chance, these rules tell about a fifth as many stories.
 */
export interface EvoRules {
  /** Periods with fewer lists than this are dimmed and ignored when grouping rows (and, without blocks, stories). */
  minLists: number;
  /** n under each period is dimmed below this. */
  dimLists: number;
  /** What changed needs at least this many periods it can read (reliable ones; with blocks, any with lists). */
  minPeriods: number;
  /** 0: every reliable period is a point of the story. N: the periods with lists, cut into N blocks of about equal lists. */
  blocks: number;
  /** With blocks: each block needs at least this many lists, else there are too few lists for stories. */
  minBlockLists: number;
  /** Compared points must differ by this z score (two-proportion test on their lists); 0 = no test. */
  z: number;
  /** The same when one side is a peak or a low picked among the points (the pick favours chance highs). */
  zPicked: number;
  /** New tech starts under this share and rises by `move` points; fading falls by `move` points to at most `keep` of where it started. */
  newFrom: number;
  move: number;
  keep: number;
}

/** The test What changed uses where the rules set none (months, weeks: z = 0): the evolution table's own 95%. */
export const STORY_Z = 1.96;

export const EVO_RULES: Record<Gran, EvoRules> = {
  month: { minLists: EVO.minLists, dimLists: EVO.dimLists, minPeriods: 4, blocks: 0, minBlockLists: 0, z: 0, zPicked: 0, newFrom: 10, move: 20, keep: 0.6 },
  week: { minLists: EVO.minLists, dimLists: EVO.dimLists, minPeriods: 4, blocks: 0, minBlockLists: 0, z: 0, zPicked: 0, newFrom: 10, move: 20, keep: 0.6 },
  quarter: { minLists: 3, dimLists: 10, minPeriods: 6, blocks: 3, minBlockLists: 10, z: 2.33, zPicked: 3, newFrom: 15, move: 15, keep: 0.7 },
  year: { minLists: 8, dimLists: 20, minPeriods: 3, blocks: 0, minBlockLists: 0, z: 2.33, zPicked: 3, newFrom: 15, move: 15, keep: 0.7 },
};

/**
 * Cut `idx` (period indexes, in order) into `n` consecutive non-empty blocks with about the same
 * total of `lists`: each cut falls where the running total comes closest to the next multiple of total / n.
 */
export function balancedBlocks(idx: number[], lists: number[], n: number): number[][] {
  if (idx.length < n) return [];
  const total = idx.reduce((s, i) => s + lists[i], 0);
  const out: number[][] = [];
  let start = 0;
  let run = 0;
  for (let b = 1; b < n; b++) {
    const target = (b * total) / n;
    let end = start; // last position (in idx) of this block
    let sum = run + lists[idx[end]];
    // Extend while the next period brings the total closer to the target, leaving a period per later block.
    while (end + 1 < idx.length - (n - b) && Math.abs(sum + lists[idx[end + 1]] - target) <= Math.abs(sum - target)) {
      end += 1;
      sum += lists[idx[end]];
    }
    out.push(idx.slice(start, end + 1));
    start = end + 1;
    run = sum;
  }
  out.push(idx.slice(start));
  return out;
}

// --- evolution table -------------------------------------------------------------------------

export interface EvoCell {
  pct: number | null; // 0..100 of the month's lists playing the card; null = no lists that month
  avg: number | null; // average copies when played
  playing: number; // lists playing it
}

export type EvoGroup = "moving" | "flex" | "core";

export interface EvoRow {
  key: string;
  oracle_id: string | null;
  name: string;
  cells: EvoCell[];
  min: number;
  max: number;
  first: number | null; // first reliable month (with blocks: the first third of the lists)
  last: number | null; // last reliable month (with blocks: the last third)
  change: number | null; // last − first, points
  /** The change is beyond chance: at least EVO.flat points and a two-proportion test on the lists of the
   * first and last points (95%); never on a thin table (Evolution.thin). */
  significant: boolean;
  mean: number; // mean pct over reliable months
  group: EvoGroup;
}

export interface Evolution {
  board: Board;
  rules: EvoRules; // the granularity's thresholds (EVO_RULES)
  months: string[]; // period keys (months, weeks, quarters or years)
  lists: number[]; // card lists per period
  reliable: boolean[]; // lists >= rules.minLists (or every period with lists when none qualifies)
  /** No period reaches rules.minLists (a narrow filter): rows are not grouped as moving and no change is marked. */
  thin: boolean;
  blocks: number[][] | null; // with rules.blocks: the thirds of the lists rows are grouped on (min, max, first, last, change)
  firstIdx: number; // first reliable month index (-1 when none)
  lastIdx: number;
  rows: { moving: EvoRow[]; flex: EvoRow[]; core: EvoRow[] };
  totalLists: number;
}

/** The evolution table; `rows[].month` holds each row's period key (one of `months`). */
export function evolution(rows: ListCardRow[], months: string[], board: Board, rules: EvoRules = EVO_RULES.month): Evolution {
  const mIdx = new Map(months.map((m, i) => [m, i]));
  const listSets = months.map(() => new Set<number>());
  for (const r of rows) {
    const mi = mIdx.get(r.month);
    if (mi !== undefined) listSets[mi].add(r.lid);
  }
  return evolutionFrom(
    cardCounts(rows, (r) => r.month),
    listSets.map((x) => x.size),
    months,
    board,
    rules,
  );
}

/**
 * The evolution table from per-period card counts (lib/aggregate.ts cardCounts, or the database's
 * lib/queries.ts archetypeCardCounts) and the card lists of each period of `months` (`lists[i]`).
 */
export function evolutionFrom(counts: CardCount[], lists: number[], months: string[], board: Board, rules: EvoRules = EVO_RULES.month): Evolution {
  const mIdx = new Map(months.map((m, i) => [m, i]));
  const cards = new Map<string, { oracle_id: string | null; name: string; play: number[]; copies: number[] }>();
  for (const r of counts) {
    const mi = mIdx.get(r.period);
    if (mi === undefined || r.board !== board || isBasicName(r.name)) continue;
    let c = cards.get(r.key);
    if (!c) {
      c = { oracle_id: r.oracle_id, name: r.name, play: months.map(() => 0), copies: months.map(() => 0) };
      cards.set(r.key, c);
    }
    c.play[mi] += r.lists;
    c.copies[mi] += r.copies;
  }
  let reliable = lists.map((n) => n >= rules.minLists);
  const thin = !reliable.some(Boolean);
  if (thin) reliable = lists.map((n) => n > 0);
  const firstIdx = reliable.indexOf(true);
  const lastIdx = reliable.lastIndexOf(true);
  // With `rules.blocks` (Old School quarters) rows are grouped, and their change read, on the
  // same thirds of the lists as What changed: single quarters of 3–15 lists swing by chance.
  const withLists = months.map((_, i) => i).filter((i) => lists[i] > 0);
  const blocks = rules.blocks && withLists.length >= rules.blocks ? balancedBlocks(withLists, lists, rules.blocks) : null;
  // Every period under EVO.thinLists (the table hatches them all): rows read on all the lists pooled.
  const pooledOnly = !blocks && withLists.length > 0 && lists.every((n) => n < EVO.thinLists);

  const out: EvoRow[] = [];
  for (const [key, c] of cards) {
    const cells: EvoCell[] = months.map((_, i) => {
      const n = lists[i];
      const p = c.play[i];
      return { pct: n ? (100 * p) / n : null, avg: p ? c.copies[i] / p : null, playing: p };
    });
    const pooled = (b: number[]) => (100 * b.reduce((s, i) => s + cells[i].playing, 0)) / b.reduce((s, i) => s + lists[i], 0);
    // Every period thinner than EVO.thinLists: one pooled share, no change read (1 of 1 → 0 of 1 is no −100).
    const vals = blocks ? blocks.map(pooled) : pooledOnly ? [pooled(withLists)] : cells.filter((_, i) => reliable[i]).map((x) => x.pct ?? 0);
    if (!vals.length) continue;
    const max = Math.max(...vals);
    if (max < EVO.shown) continue;
    const min = Math.min(...vals);
    const first = blocks ? vals[0] : firstIdx >= 0 && !pooledOnly ? (cells[firstIdx].pct ?? 0) : null;
    const last = blocks ? vals[vals.length - 1] : lastIdx >= 0 && !pooledOnly ? (cells[lastIdx].pct ?? 0) : null;
    const group: EvoGroup = min >= EVO.core ? "core" : !thin && max - min >= EVO.moving ? "moving" : "flex";
    const change = first !== null && last !== null && (blocks || firstIdx !== lastIdx) ? last - first : null;
    // The lists playing it, and all lists, at the first and the last point.
    const at = (b: number[]) => [b.reduce((s, i) => s + cells[i].playing, 0), b.reduce((s, i) => s + lists[i], 0)];
    const [pA, nA] = blocks ? at(blocks[0]) : at([firstIdx]);
    const [pB, nB] = blocks ? at(blocks[blocks.length - 1]) : at([lastIdx]);
    const significant = !thin && change !== null && Math.abs(change) >= EVO.flat && isSignificant(pA, nA, pB, nB, rules.z || 1.96); // What changed's threshold where it has one (quarters, years)
    out.push({
      key,
      oracle_id: c.oracle_id,
      name: c.name,
      cells,
      min,
      max,
      first,
      last,
      change,
      significant,
      mean: vals.reduce((s, v) => s + v, 0) / vals.length,
      group,
    });
  }
  const byChange = (a: EvoRow, b: EvoRow) => (b.change ?? 0) - (a.change ?? 0) || b.mean - a.mean || a.name.localeCompare(b.name);
  return {
    board,
    rules,
    months,
    lists,
    reliable,
    thin,
    blocks,
    firstIdx,
    lastIdx,
    totalLists: lists.reduce((s, n) => s + n, 0), // each list is in one period
    rows: {
      moving: out.filter((r) => r.group === "moving").sort(byChange),
      flex: out.filter((r) => r.group === "flex").sort(byChange),
      core: out.filter((r) => r.group === "core").sort((a, b) => b.mean - a.mean || a.name.localeCompare(b.name)),
    },
  };
}

// --- small samples -------------------------------------------------------------------------

/**
 * The default time step when a view offers several (Old School: quarter, then year): the first,
 * unless the median period of it has fewer than EVO.thinLists lists and a coarser step is offered
 * (`perPeriod`: lists in each period of the first step, from the archetype's first list). Then the
 * coarser one: most quarters of 2 lists say nothing, a year of 8 says a little.
 */
export function defaultGran(grans: readonly Gran[], perPeriod: number[]): Gran {
  const coarser = grans.includes("year") && grans[0] !== "year";
  if (!coarser || !perPeriod.length) return grans[0];
  const sorted = [...perPeriod].sort((a, b) => a - b);
  return (median(sorted) ?? 0) < EVO.thinLists ? "year" : grans[0];
}

/** The index of the first period with lists: earlier, empty periods are cut from the table (0 when none have lists). */
export const firstWithLists = (lists: number[]): number => Math.max(0, lists.findIndex((n) => n > 0));

export interface Widening {
  label: string; // "include every placing"
  filters: Filters;
}

/**
 * Ways to widen thin filters, one change each, only those that apply: every placing (not only top
 * 8), any event size, both platforms, every region and rule set, and (`range`) a longer range, the
 * next of 12 months, 2 or 5 years, back to `first` (the first month with data).
 */
export function widenings(f: Filters, first: string, range = true): Widening[] {
  const out: Widening[] = [];
  if (f.top8) out.push({ label: "every placing, not only top 8", filters: { ...f, top8: false } });
  if (f.minPlayers > 0) out.push({ label: "events of any size", filters: { ...f, minPlayers: 0 } });
  if (f.platform !== "all") out.push({ label: "MTGO and paper", filters: { ...f, platform: "all" } });
  if (f.country) out.push({ label: "every region", filters: { ...f, country: null } });
  if (f.rules) out.push({ label: "every rule set", filters: { ...f, rules: null } });
  if (range && f.from > first) {
    const span = monthsBetween(f.from, f.to).length;
    const next = [12, 24, 60].find((n) => n > span);
    if (next) {
      const from = addMonths(f.to, -(next - 1));
      out.push({ label: `the last ${next < 24 ? `${next} months` : `${next / 12} years`}`, filters: { ...f, from: from < first ? first : from } });
    }
  }
  return out;
}

// --- "What changed" stories ----------------------------------------------------------------

export type StoryKind = "new" | "dip" | "fading" | "seasonal";

export interface Story {
  kind: StoryKind;
  row: EvoRow;
  /** Parts of the sentence: plain strings and {b} bold numbers. */
  text: (string | { b: string })[];
  /** The two points the tag compares, named ("Jan ’26 → Oct ’26"): the change the story is tested on. */
  compared: string;
  series: (number | null)[]; // pct per month, null when the month isn't reliable
  mark: number; // month index to emphasise
}

export const STORY_TITLE: Record<StoryKind, string> = {
  new: "New tech",
  dip: "Dip and return",
  fading: "Fading",
  seasonal: "Seasonal",
};

const p0 = (v: number) => `${Math.round(v)}%`;

/**
 * The points What changed compares, each a list of period indexes: every reliable period on its
 * own, or (`rules.blocks`) the periods with lists cut into blocks of about equal lists. Empty when
 * there are too few periods or lists to tell stories (the panel then says so).
 */
export function storyPoints(evo: Evolution): number[][] {
  const { rules } = evo;
  const all = evo.months.map((_, i) => i);
  if (!rules.blocks) {
    const idx = all.filter((i) => evo.reliable[i] && evo.lists[i] >= rules.minLists);
    return idx.length >= rules.minPeriods ? idx.map((i) => [i]) : [];
  }
  const idx = all.filter((i) => evo.lists[i] > 0);
  if (idx.length < rules.minPeriods) return [];
  const blocks = balancedBlocks(idx, evo.lists, rules.blocks);
  return blocks.every((b) => b.reduce((s, i) => s + evo.lists[i], 0) >= rules.minBlockLists) ? blocks : [];
}

/**
 * How What changed reads one evolution at its story points: a point's value for a card row (`at`,
 * pooled over the point's periods), whether two points differ beyond chance (`sig`), the highest and
 * lowest points in a stretch, and how a point is named (`name`) and marked on the sparkline (`mid`).
 */
interface StoryReader {
  evo: Evolution;
  rules: EvoRules;
  pts: number[]; // each point by its first period index
  first: number; // the first and last points
  last: number;
  at: (r: EvoRow, i: number) => number;
  sig: (r: EvoRow, a: number, b: number, picked?: boolean) => boolean;
  series: (r: EvoRow) => (number | null)[];
  argmax: (r: EvoRow, from: number, to: number) => number;
  argmin: (r: EvoRow, from: number, to: number) => number;
  name: (i: number) => string;
  mid: (i: number) => number;
  span: (from: string, to: string) => string;
  lastPeriod: (i: number) => number; // the last period of a point's block
  compared: (a: number, b: number) => string; // the points a story spans, named: "Jan ’26 → Oct ’26"
}

function storyReader(evo: Evolution, points: number[][], label: (period: string) => string, span: (from: string, to: string) => string): StoryReader {
  const { rules } = evo;
  // A point is named by its first period index; `block` maps that to all of its periods.
  const pts = points.map((p) => p[0]);
  const block = new Map(points.map((p) => [p[0], p]));
  const periods = (i: number) => block.get(i) ?? [i];
  const pooled = (r: EvoRow, i: number) => {
    let x = 0;
    let n = 0;
    for (const b of periods(i)) {
      x += r.cells[b].playing;
      n += evo.lists[b];
    }
    return { x, n };
  };
  const at = (r: EvoRow, i: number) => {
    const { x, n } = pooled(r, i);
    return n ? (100 * x) / n : 0;
  };
  // `picked`: one side is the highest or lowest of the points, which a plain test would overrate.
  // Untested rules (months, weeks) still need the evolution table's own test (95%): a tag never
  // calls a move the table beside it shows as within normal variation.
  const sig = (r: EvoRow, a: number, b: number, picked = false) => {
    const pa = pooled(r, a);
    const pb = pooled(r, b);
    return isSignificant(pa.x, pa.n, pb.x, pb.n, (picked ? rules.zPicked : rules.z) || STORY_Z);
  };
  // The sparkline: each point's value over all of its periods (a step for blocks), null elsewhere.
  const series = (r: EvoRow) => {
    const out: (number | null)[] = r.cells.map(() => null);
    for (const p of points) for (const i of p) out[i] = at(r, p[0]);
    return out;
  };
  const argmax = (r: EvoRow, from: number, to: number) => {
    let best = from;
    for (const i of pts) if (i >= from && i <= to && at(r, i) > at(r, best)) best = i;
    return best;
  };
  const argmin = (r: EvoRow, from: number, to: number) => {
    let best = from;
    for (const i of pts) if (i >= from && i <= to && at(r, i) < at(r, best)) best = i;
    return best;
  };
  const name = (i: number) => {
    const w = periods(i);
    return w.length > 1 ? span(evo.months[w[0]], evo.months[w[w.length - 1]]) : label(evo.months[i]);
  };
  /** The period to mark on the sparkline for a point: the middle of its block. */
  const mid = (i: number) => {
    const w = periods(i);
    return w[Math.floor((w.length - 1) / 2)];
  };
  const lastPeriod = (i: number) => periods(i)[periods(i).length - 1];
  // Blocks are named by their place (a span of quarters is too long for a tag): "1st → last third".
  const third = (i: number) => ["1st", "middle", "last"][pts.indexOf(i)] ?? name(i);
  const compared = (a: number, b: number) => (rules.blocks === 3 ? `${third(a)} → ${third(b)} third` : `${name(a)} → ${name(b)}`);
  return { evo, rules, pts, first: pts[0], last: pts[pts.length - 1], at, sig, series, argmax, argmin, name, mid, span, lastPeriod, compared };
}

interface Candidate {
  score: number;
  story: Story;
}

/**
 * The card's pooled share of lists in the periods of the table before the first story point (the
 * months under rules.minLists at the start of the range: Nov–Dec when January is the first reliable
 * month), or null when they hold fewer than EVO.thinLists lists. New tech must not fire for a card
 * that was already common there: 3 of 8 lists in Nov is not "new" in January.
 */
export function shareBefore(evo: Evolution, r: EvoRow, first: number): number | null {
  let x = 0;
  let n = 0;
  for (let i = 0; i < first; i++) {
    x += r.cells[i].playing;
    n += evo.lists[i];
  }
  return n >= EVO.thinLists ? (100 * x) / n : null;
}

/**
 * New tech: the biggest rise from a low start (under rules.newFrom, 10% for months), first → last
 * beyond chance, and not common in the thinner periods shown before the start (shareBefore).
 */
function newTech(rd: StoryReader, r: EvoRow, series: (number | null)[]): Candidate | null {
  const { at, first: f, last: l, name: m, rules } = rd;
  const first = at(r, f);
  const last = at(r, l);
  if (first >= rules.newFrom) return null;
  const before = shareBefore(rd.evo, r, f);
  if (before !== null && before >= rules.newFrom) return null;
  const pk = rd.argmax(r, f, l);
  const peak = at(r, pk);
  if (!(peak - first >= rules.move && last - first >= rules.move / 2 && rd.sig(r, f, l))) return null;
  const text: Story["text"] =
    pk === l || last >= peak - 3
      ? [`${p0(first)} of lists in ${m(f)} → `, { b: p0(last) }, ` in ${m(l)}`]
      : [`${p0(first)} of lists in ${m(f)} → peaked at `, { b: p0(peak) }, ` in ${m(pk)} → `, { b: p0(last) }, ` in ${m(l)}`];
  return { score: peak - first + (last - first), story: { kind: "new", row: r, text, compared: rd.compared(f, l), series, mark: rd.mid(pk) } };
}

/**
 * Fading: the biggest fall from the start, first → last, as the evolution table reads it: from over
 * 20%, by rules.move points, to rules.keep of the start or less, beyond chance. Measured from the
 * start, not from a peak: a high month picked among twelve overstates the drop.
 */
function fading(rd: StoryReader, r: EvoRow, series: (number | null)[]): Candidate | null {
  const { at, first: f, last: l, name: m, rules } = rd;
  const first = at(r, f);
  const last = at(r, l);
  if (!(first > 20 && first - last >= rules.move && last <= rules.keep * first && rd.sig(r, f, l))) return null;
  const text: Story["text"] = [`${p0(first)} of lists in ${m(f)} → `, { b: p0(last) }, ` in ${m(l)}`];
  return { score: first - last, story: { kind: "fading", row: r, text, compared: rd.compared(f, l), series, mark: rd.mid(l) } };
}

/** Dip and return: a ≥ 25-point dip from the earlier high that recovered most of the way. */
function dipAndReturn(rd: StoryReader, r: EvoRow, series: (number | null)[]): Candidate | null {
  const { at, first: f, last: l, name: m } = rd;
  const lo = rd.argmin(r, f, l);
  if (lo === f || lo === l) return null;
  const bi = rd.argmax(r, f, lo);
  const before = at(r, bi);
  const low = at(r, lo);
  const ai = rd.argmax(r, lo, l);
  const after = at(r, ai);
  const last = at(r, l);
  if (!(before - low >= 25 && after - low >= 20 && last - low >= 15 && rd.sig(r, bi, lo, true) && rd.sig(r, lo, ai, true))) return null;
  return {
    score: Math.min(before - low, after - low),
    story: {
      kind: "dip",
      row: r,
      text: [`${p0(before)} in ${m(bi)}, fell to `, { b: p0(low) }, ` in ${m(lo)}, back to `, { b: p0(last) }, ` in ${m(l)}`],
      compared: rd.compared(bi, l),
      series,
      mark: rd.mid(lo),
    },
  };
}

/** Seasonal: a hump of ≥ 3 periods at least 20 points above both ends. */
function seasonal(rd: StoryReader, r: EvoRow, series: (number | null)[]): Candidate | null {
  const { at, first: f, last: l, name: m, pts } = rd;
  const first = at(r, f);
  const last = at(r, l);
  const base = Math.max(first, last);
  const high = pts.filter((i) => at(r, i) >= base + 20);
  if (high.length < 3 || high.includes(f) || high.includes(l)) return null;
  const lo = high[0];
  const hi = high[high.length - 1];
  const contiguous = pts.filter((i) => i >= lo && i <= hi).every((i) => at(r, i) >= base + 10);
  const pk = rd.argmax(r, lo, hi);
  if (!(contiguous && rd.sig(r, first >= last ? f : l, pk, true))) return null;
  const peak = at(r, pk);
  const hump = rd.span(rd.evo.months[lo], rd.evo.months[rd.lastPeriod(hi)]);
  return {
    score: peak - base,
    story: {
      kind: "seasonal",
      row: r,
      text: [`${p0(first)} in ${m(f)}, up to `, { b: p0(peak) }, ` in ${hump}, `, { b: p0(last) }, ` in ${m(l)}`],
      compared: rd.compared(f, l),
      series,
      mark: rd.mid(pk),
    },
  };
}

/** The story kinds in the order they are tried per card (equal scores keep this order). */
const STORY_RULES = [newTech, fading, dipAndReturn, seasonal];

/** Best story of each kind first (new, dip, fading, seasonal), then up to 4 with the next best of any kind; one story per card. */
function pickStories(cands: Candidate[]): Story[] {
  const sorted = [...cands].sort((a, b) => b.score - a.score);
  const used = new Set<string>();
  const out: Story[] = [];
  for (const kind of ["new", "dip", "fading", "seasonal"] as StoryKind[]) {
    const c = sorted.find((x) => x.story.kind === kind && !used.has(x.story.row.key));
    if (c) {
      used.add(c.story.row.key);
      out.push(c.story);
    }
  }
  for (const c of sorted) {
    if (out.length >= 4) break;
    if (used.has(c.story.row.key)) continue;
    used.add(c.story.row.key);
    out.push(c.story);
  }
  return out;
}

/**
 * Rule-based stories from the evolution rows (main deck), read at the points storyPoints gives
 * (none when there are too few lists). A point that pools several periods is named by its span
 * (`span`, e.g. "Q2 ’22–Q1 ’24"); the compared points must differ beyond chance (`rules.z`, else STORY_Z).
 */
export function whatChanged(
  evo: Evolution,
  label: (period: string) => string,
  span: (from: string, to: string) => string = (a, b) => `${label(a)}–${label(b)}`,
): Story[] {
  const points = storyPoints(evo);
  if (!points.length) return [];
  const rd = storyReader(evo, points, label, span);
  const cands: Candidate[] = [];
  for (const r of [...evo.rows.moving, ...evo.rows.flex]) {
    const series = rd.series(r);
    for (const rule of STORY_RULES) {
      const c = rule(rd, r, series);
      if (c) cands.push(c);
    }
  }
  return pickStories(cands);
}

// --- month-over-month average list change ---------------------------------------------------

// --- prices ------------------------------------------------------------------------------------

export interface ListCost {
  lid: number;
  price: number; // in whatever currency the price map holds
  missing: number; // card rows without a price
}

/** Price of each list (main + side) from a per-card price map (cheapest printing). */
export function listPrices(rows: ListCardRow[], price: Map<string, number>): Map<number, ListCost> {
  const out = new Map<number, ListCost>();
  for (const r of rows) {
    const e = out.get(r.lid) ?? { lid: r.lid, price: 0, missing: 0 };
    const p = r.oracle_id ? price.get(r.oracle_id) : undefined;
    if (p === undefined) e.missing += 1;
    else e.price += r.qty * p;
    out.set(r.lid, e);
  }
  return out;
}

export { quantile }; // defined in lib/prices.ts; still exported here for callers of the cost helpers

/**
 * The lists near the median, the base of the cost drivers: those priced within 25% of the archetype's median list (always with the
 * middle list or two), half a cent of slack for float sums. Cost drivers are worked out on these only,
 * so the lists of a dearer build (Gro-A-Tog lists with Mox Diamond at ten times the median) do not make
 * its expensive card "most of the cost" of a deck most players build for a tenth of it.
 * SQL uses the same band (lib/queries.ts NEAR_MEDIAN_LISTS).
 */
export function medianBand(prices: number[]): { lo: number; hi: number } | null {
  const sorted = [...prices].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const lower = sorted[Math.floor((sorted.length - 1) / 2)];
  const upper = sorted[Math.ceil((sorted.length - 1) / 2)];
  const mid = (lower + upper) / 2;
  return { lo: Math.min(mid * (1 - MEDIAN_SPREAD), lower) - BAND_SLACK, hi: Math.max(mid * (1 + MEDIAN_SPREAD), upper) + BAND_SLACK };
}
export const MEDIAN_SPREAD = 0.25;
export const BAND_SLACK = 0.005;

/** A card's share of what a list near the median costs (the cost drivers). */
export interface CostShare {
  key: string;
  oracle_id: string | null;
  name: string;
  share: number; // 0..1 of the summed cost of the lists near the median (medianBand)
  price: number; // price of one copy
  lists: number; // lists near the median playing it
}

export interface Cost {
  lists: number;
  median: number | null;
  p10: number | null;
  p90: number | null;
  min: number | null;
  max: number | null;
  drivers: CostShare[];
  nearMedian: number; // lists near the median (medianBand), the drivers' base
  incomplete: number; // lists with at least one unpriced card
}

export function costToBuild(rows: ListCardRow[], price: Map<string, number>, top = 3): Cost {
  const lists = [...listPrices(rows, price).values()];
  const band = medianBand(lists.map((l) => l.price));
  const near = new Set(lists.filter((l) => band && l.price >= band.lo && l.price <= band.hi).map((l) => l.lid));
  const by = new Map<string, CostCard & { lids: Set<number> }>();
  for (const r of rows) {
    const p = r.oracle_id ? price.get(r.oracle_id) : undefined;
    if (p === undefined || !near.has(r.lid)) continue;
    const e = by.get(r.oracle_id!) ?? { oracle_id: r.oracle_id!, name: r.name, price: p, cost: 0, lists: 0, lids: new Set<number>() };
    e.cost += r.qty * p;
    e.lids.add(r.lid);
    by.set(r.oracle_id!, e);
  }
  const cards = [...by.values()].map(({ lids, ...c }) => ({ ...c, lists: lids.size }));
  return costFrom(lists, cards, top);
}

/**
 * Cost to build from the price of each list (`lists`, as listPrices gives them) and, per priced card,
 * its cost over the lists near the median (lib/queries.ts archetypeCostCards).
 */
export function costFrom(lists: ListCost[], cards: CostCard[], top = 3): Cost {
  const totals = lists.map((p) => p.price).sort((a, b) => a - b);
  const band = medianBand(totals);
  const near = band ? totals.filter((v) => v >= band.lo && v <= band.hi) : [];
  const sumNear = near.reduce((s, v) => s + v, 0);
  const drivers = cards
    .map((c) => ({ key: c.oracle_id, oracle_id: c.oracle_id, name: c.name, share: sumNear ? c.cost / sumNear : 0, price: c.price, lists: c.lists }))
    .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name))
    .slice(0, top);
  return {
    lists: totals.length,
    median: median(totals),
    p10: quantile(totals, 0.1),
    p90: quantile(totals, 0.9),
    min: totals[0] ?? null,
    max: totals[totals.length - 1] ?? null,
    drivers,
    nearMedian: near.length,
    incomplete: lists.filter((p) => p.missing > 0).length,
  };
}

// --- typical list and per-list differences ---------------------------------------------------

function byList(rows: ListCardRow[]): Map<number, Map<string, { name: string; qty: number }>> {
  const out = new Map<number, Map<string, { name: string; qty: number }>>();
  for (const r of rows) {
    if (r.board !== "main") continue;
    const m = out.get(r.lid) ?? new Map<string, { name: string; qty: number }>();
    const k = cardKeyOf(r);
    const e = m.get(k) ?? { name: r.name, qty: 0 };
    e.qty += r.qty;
    m.set(k, e);
    out.set(r.lid, m);
  }
  return out;
}

/**
 * The real list closest to the average list (L1 distance over main-deck copies), lists with a full main deck (60+)
 * first: a list printed a card short is nearer the average by that copy. In integers (n lists, S_k copies of card k
 * over their main decks: n times the distance, less sum_k S_k, which is the same for every list), so lists exactly as
 * far apart tie and the newest wins. The page asks lib/queries/archetype.ts typicalList, the same in SQL (and
 * scraper/metasql.py typical_sql, agg_typical's).
 */
export function typicalListId(rows: ListCardRow[]): number | null {
  const lists = new Set<number>();
  const total = new Map<string, number>(); // S_k
  for (const r of rows) {
    lists.add(r.lid);
    if (r.board === "main") total.set(cardKeyOf(r), (total.get(cardKeyOf(r)) ?? 0) + r.qty);
  }
  const n = lists.size;
  let best: number | null = null;
  let bestD = Infinity;
  let bestOk = false;
  for (const [lid, cards] of byList(rows)) {
    let d = 0;
    let main = 0;
    for (const [k, c] of cards) {
      const s = total.get(k) ?? 0;
      d += Math.abs(c.qty * n - s) - s;
      main += c.qty;
    }
    const ok = main >= MAIN_MIN;
    if ((ok && !bestOk) || (ok === bestOk && (d < bestD || (d === bestD && best !== null && lid > best)))) {
      bestD = d;
      best = lid;
      bestOk = ok;
    }
  }
  return best;
}

// --- share change significance -------------------------------------------------------------

/** Two-proportion z-test at 95%: is x1/n1 different from x2/n2? The test itself is lib/stats.ts. */
export const significant = (x1: number, n1: number, x2: number, n2: number): boolean => isSignificant(x1, n1, x2, n2);

// --- heat ramp -----------------------------------------------------------------------------

/**
 * Seven steps of the "ink density" ramp (--h0..--h6 in app/globals.css, about 10 L* apart): ink
 * text on h0..h3, paper text from h4 (every pair ≥ 4.9:1 in both themes). `heat-0` gives the
 * lightest step a hairline edge so 0–10% cells don't vanish into the paper.
 */
export const HEAT_STEPS = [
  "heat-0 bg-h0 text-h-ink-lo",
  "bg-h1 text-h-ink-lo",
  "bg-h2 text-h-ink-lo",
  "bg-h3 text-h-ink-lo",
  "bg-h4 text-h-ink-hi",
  "bg-h5 text-h-ink-hi",
  "bg-h6 text-h-ink-hi",
];

/** Ramp step (0..6) for a value on a 0..max scale. */
export function heatStep(v: number, max = 100): number {
  const x = Math.max(0, Math.min(1, v / max));
  if (x < 0.1) return 0;
  return Math.min(6, 1 + Math.floor((x - 0.1) / (0.9 / 6)));
}
