// Pure computations over query results (no SQL here).
import { cardKeyOf } from "./cards";
import { groupBy } from "./collections";
import type { Archetype, CardCount, DeckPrice, ListCardRow, MonthCount } from "./queries";

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// --- meta ------------------------------------------------------------------------------------

export interface MetaRow {
  arch: Archetype;
  decks: number;
  share: number; // 0..1
  top8: number;
  conversion: number | null; // top-8 share / field share
  medianPrice: number | null;
  priced: number; // lists the median is based on
  monthly: number[]; // share per month in range
}

export interface Meta {
  months: string[];
  total: number;
  totalTop8: number;
  monthTotals: number[];
  rows: MetaRow[];
}

/** An archetype id as a Map key: the id, or "null" for the decks no archetype claims. */
export const aidKey = (aid: number | null) => (aid === null ? "null" : String(aid));

export function buildMeta(counts: MonthCount[], months: string[], archs: Archetype[], prices: DeckPrice[]): Meta {
  const monthIdx = new Map(months.map((m, i) => [m, i]));
  const monthTotals = months.map(() => 0);
  const by = new Map<string, { n: number; t8: number; monthly: number[] }>();
  let total = 0;
  let totalTop8 = 0;
  for (const c of counts) {
    const i = monthIdx.get(c.month);
    if (i === undefined) continue;
    monthTotals[i] += c.n;
    total += c.n;
    totalTop8 += c.t8;
    const k = aidKey(c.aid);
    const e = by.get(k) ?? { n: 0, t8: 0, monthly: months.map(() => 0) };
    e.n += c.n;
    e.t8 += c.t8;
    e.monthly[i] += c.n;
    by.set(k, e);
  }
  const priceBy = groupBy(prices, (p) => aidKey(p.aid), (p) => p.price);
  const rows: MetaRow[] = [];
  for (const arch of archs) {
    const e = by.get(aidKey(arch.id));
    if (!e) continue;
    const share = e.n / total;
    const ps = priceBy.get(aidKey(arch.id)) ?? [];
    rows.push({
      arch,
      decks: e.n,
      share,
      top8: e.t8,
      conversion: totalTop8 ? e.t8 / totalTop8 / share : null,
      medianPrice: median(ps),
      priced: ps.length,
      monthly: e.monthly.map((n, i) => (monthTotals[i] ? n / monthTotals[i] : 0)),
    });
  }
  rows.sort((a, b) => b.decks - a.decks || a.arch.name.localeCompare(b.arch.name));
  return { months, total, totalTop8, monthTotals, rows };
}

/** Share per archetype over a set of counts. */
export function shares(counts: MonthCount[]): { total: number; by: Map<string, number> } {
  const by = new Map<string, number>();
  let total = 0;
  for (const c of counts) {
    total += c.n;
    by.set(aidKey(c.aid), (by.get(aidKey(c.aid)) ?? 0) + c.n);
  }
  return { total, by };
}

// --- archetype card lists ----------------------------------------------------------------------

export interface CardStat {
  key: string; // oracle_id, or "raw:<name>" for unmatched names
  oracle_id: string | null;
  name: string;
  lists: number; // lists playing it
  pct: number; // lists playing it / all lists
  avg: number; // average copies when played
}

export interface BoardStats {
  lists: number;
  main: CardStat[];
  side: CardStat[];
}

/**
 * Inclusion and average copies per card over the rows' lists. Test oracle only: the site reads the
 * same from the summary tables (cardStatsFrom over lib/queries.ts archetypeCardCounts), and
 * lib/__tests__/evolution.test.ts checks the two agree on raw rows.
 */
export function cardStats(rows: ListCardRow[]): BoardStats {
  const lists = new Set(rows.map((r) => r.lid));
  return cardStatsFrom(cardCounts(rows, (r) => r.month), lists.size);
}

/**
 * Card rows summed per period, board and card (lib/queries.ts archetypeCardCounts reads the same
 * from the database): lists playing the card (once per list, though a card may come under two
 * spellings) and copies; `period` picks each row's bucket. In order of first appearance.
 */
export function cardCounts(rows: ListCardRow[], period: (r: ListCardRow) => string): CardCount[] {
  const out = new Map<string, CardCount>();
  const seen = new Set<string>();
  for (const r of rows) {
    const k = cardKeyOf(r);
    const p = period(r);
    const id = `${p}|${r.board}|${k}`;
    let e = out.get(id);
    if (!e) {
      e = { period: p, board: r.board, key: k, oracle_id: r.oracle_id, name: r.name, lists: 0, copies: 0 };
      out.set(id, e);
    }
    const once = `${r.lid}|${id}`;
    if (!seen.has(once)) {
      seen.add(once);
      e.lists += 1;
    }
    e.copies += r.qty;
  }
  return [...out.values()];
}

/** cardStats from per-period card counts (periods summed; each list is in one period) over `lists` lists. */
export function cardStatsFrom(counts: CardCount[], lists: number): BoardStats {
  const acc = { main: new Map<string, CardStat & { copies: number }>(), side: new Map<string, CardStat & { copies: number }>() };
  for (const c of counts) {
    const m = acc[c.board === "side" ? "side" : "main"];
    const e = m.get(c.key) ?? { key: c.key, oracle_id: c.oracle_id, name: c.name, lists: 0, pct: 0, avg: 0, copies: 0 };
    e.lists += c.lists;
    e.copies += c.copies;
    m.set(c.key, e);
  }
  const finish = (m: Map<string, CardStat & { copies: number }>) =>
    [...m.values()]
      .map(({ copies, ...s }) => ({ ...s, pct: s.lists / lists, avg: copies / s.lists }))
      .sort((a, b) => b.pct - a.pct || b.avg - a.avg || a.name.localeCompare(b.name));
  return { lists, main: finish(acc.main), side: finish(acc.side) };
}

// --- new tech --------------------------------------------------------------------------------

export interface TechMove {
  key: string;
  oracle_id: string | null;
  name: string;
  before: number; // share of lists main-decking it (0..1)
  after: number;
  playingAfter: number; // lists main-decking it in the last month
}

export interface FirstSeen {
  key: string;
  oracle_id: string | null;
  name: string;
  lists: number; // lists in the range playing it (any board)
  boards: string; // "main", "side" or "main + side"
}

