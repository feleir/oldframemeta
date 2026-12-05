// Which archetypes fit a budget (the Budget page). An archetype fits when its median list costs up to
// the budget, or when enough of its lists under the budget made a top 8: Burn's median list runs to
// €366 with Cursed Scroll and fetch lands, but dozens of €60–€150 Burn lists place, so a €300 player
// should see it. Then the page's model (app/budget/page.tsx only renders it): the archetype rows
// (budgetRows), the groups for a budget (budgetGroups), the cheapest top-8 lists, the prices to watch
// and the picker. Pure; unit-tested in lib/__tests__/budget.test.ts.
import { aidKey, median } from "./aggregate";
import { groupBy } from "./collections";
import type { Currency } from "./currency";
import { isLeague } from "./finishes";
import type { ArchetypeExtras } from "./meta-overview";
import { money, quantile } from "./prices";
import type { Archetype, CardTrend, CostDriver, ListPrice, MonthCount } from "./queries";
import { priceMove } from "./price-move";

/** Top-8 lists under the budget an archetype needs to fit when its median list does not. */
export const MIN_PLACED_UNDER = 3;

export interface BudgetFit {
  fits: boolean;
  by: "median" | "placed" | null; // why it fits
  placedUnder: number; // its top-8 lists priced up to the budget
  cheapestPlaced: number | null; // the cheapest of them
}

/**
 * `median`: the archetype's median list price; `placed`: the prices of its fully priced top-8 lists (at
 * the events the page counts); `budget` null: any budget (everything fits, by its median).
 */
export function budgetFit(median: number, placed: number[], budget: number | null): BudgetFit {
  if (budget === null) return { fits: true, by: "median", placedUnder: placed.length, cheapestPlaced: placed.length ? Math.min(...placed) : null };
  const under = placed.filter((p) => p <= budget);
  const cheapestPlaced = under.length ? Math.min(...under) : null;
  if (median <= budget) return { fits: true, by: "median", placedUnder: under.length, cheapestPlaced };
  if (under.length >= MIN_PLACED_UNDER) return { fits: true, by: "placed", placedUnder: under.length, cheapestPlaced };
  return { fits: false, by: null, placedUnder: under.length, cheapestPlaced };
}

/** Archetypes per kind of fit for one budget: the picker's "8 fit · +6" (by the median list · by placed lists). */
export function fitCounts(rows: { median: number; placed: number[] }[], budget: number | null): { median: number; placed: number } {
  const out = { median: 0, placed: 0 };
  for (const r of rows) {
    const { by } = budgetFit(r.median, r.placed, budget);
    if (by) out[by] += 1;
  }
  return out;
}

// --- the page's model --------------------------------------------------------------------------

/** One archetype with enough priced lists: its share, list prices and what makes it expensive. */
export interface BudgetRow {
  name: string;
  slug: string;
  share: number; // of the range's decks
  lists: number; // its priced card lists
  median: number;
  lo: number; // 10th and 90th percentile list
  hi: number;
  colors: string;
  placed: number[]; // its fully priced top-8 lists at finishPlayers+ events (budgetFit)
  driver: { oracle_id: string; name: string; share: number } | null; // the card that adds most to a list near the median
  finish: ListPrice | null; // its cheapest fully priced top-8 list at a finishPlayers+ event
}

/** A fully priced list in a top 8 of a `finishPlayers`+ event; an MTGO league's 5-0 lists are not standings. */
export const placedTop8 = (l: ListPrice, finishPlayers: number) =>
  (l.rank_high ?? 99) <= 8 && (l.players ?? 0) >= finishPlayers && l.missing === 0 && !isLeague(l.event);

/** The archetypes (in `archs` order) with `minLists`+ priced lists in the range, from the page's queries. */
export function budgetRows(q: {
  archs: Archetype[];
  counts: MonthCount[]; // fieldCounts
  lists: ListPrice[]; // fieldListPrices
  drivers: CostDriver[]; // archetypeCostDrivers
  extras: Map<string, ArchetypeExtras>; // archetypeExtrasIn: the colours
  minLists: number;
  finishPlayers: number;
}): BudgetRow[] {
  const total = q.counts.reduce((s, c) => s + c.n, 0);
  const decksBy = new Map<number, number>();
  for (const c of q.counts) if (c.aid !== null) decksBy.set(c.aid, (decksBy.get(c.aid) ?? 0) + c.n);
  const listsBy = groupBy(
    q.lists.flatMap((l) => (l.aid === null ? [] : [{ aid: l.aid, l }])),
    (x) => x.aid,
    (x) => x.l,
  );
  const drivers = new Map(q.drivers.map((d) => [d.aid, d]));
  const rows: BudgetRow[] = [];
  for (const a of q.archs) {
    if (a.id === null) continue;
    const ls = listsBy.get(a.id) ?? [];
    if (!ls.length || ls.length < q.minLists) continue;
    const ps = ls.map((l) => l.cheapest).sort((x, y) => x - y);
    const d = drivers.get(a.id);
    const placed = ls.filter((l) => placedTop8(l, q.finishPlayers)).sort((x, y) => x.cheapest - y.cheapest);
    rows.push({
      name: a.name,
      slug: a.slug,
      share: total ? (decksBy.get(a.id) ?? 0) / total : 0,
      lists: ls.length,
      median: median(ps) ?? 0,
      lo: quantile(ps, 0.1) ?? 0,
      hi: quantile(ps, 0.9) ?? 0,
      colors: q.extras.get(aidKey(a.id))?.colors ?? "",
      placed: placed.map((l) => l.cheapest),
      driver: d && d.total > 0 ? { oracle_id: d.oracle_id, name: d.name, share: d.price / d.total } : null,
      finish: placed[0] ?? null,
    });
  }
  return rows;
}

/**
 * The archetypes that fit `budget` (null: any), most played first: `fits` by the median list, `placed` over it
 * at the median with MIN_PLACED_UNDER+ top-8 lists under it (a group of its own); `fitting` both.
 */
export function budgetGroups<R extends BudgetRow>(rows: R[], budget: number | null) {
  const fitting = rows
    .map((r) => ({ ...r, fit: budgetFit(r.median, r.placed, budget) }))
    .filter((r) => r.fit.fits)
    .sort((x, y) => y.share - x.share);
  return { fitting, fits: fitting.filter((r) => r.fit.by === "median"), placed: fitting.filter((r) => r.fit.by === "placed") };
}

/** The `n` cheapest placedTop8 lists of any archetype within the budget. */
export function cheapestFinishes(lists: ListPrice[], budget: number | null, finishPlayers: number, n: number): ListPrice[] {
  return lists
    .filter((l) => placedTop8(l, finishPlayers) && (budget === null || l.cheapest <= budget))
    .sort((x, y) => x.cheapest - y.cheapest)
    .slice(0, n);
}

/** The cards behind the fitting archetypes' cost (their drivers), once each: the prices to watch. */
export function watchIds(fitting: BudgetRow[]): string[] {
  return [...new Set(fitting.flatMap((r) => (r.driver ? [r.driver.oracle_id] : [])))];
}

export interface Watch {
  id: string;
  name: string;
  t: CardTrend;
  change: number; // now / before - 1
}

/** The prices to watch with a trend (now and a month before), the biggest rise first. */
export function watchList(fitting: BudgetRow[], trends: Map<string, CardTrend>): Watch[] {
  const names = new Map<string, string>();
  for (const r of fitting) if (r.driver && !names.has(r.driver.oracle_id)) names.set(r.driver.oracle_id, r.driver.name);
  return watchIds(fitting)
    .flatMap((id) => {
      const t = trends.get(id);
      const change = priceMove(t?.now, t?.before);
      return t && change !== null ? [{ id, t, name: names.get(id) ?? "", change }] : [];
    })
    .sort((a, b) => b.change - a.change);
}

export interface PickerOption {
  key: string;
  label: string; // "€100", "Any"
  note: string; // "8 fit"
  more: number; // more that fit by placed lists ("+6")
  title: string;
  href: string;
  active: boolean;
}

/** The budget picker: each preset with its counts (fitCounts), then "Any"; `href(budget)` (null: the default) links each. */
export function budgetPicker(
  rows: BudgetRow[],
  presets: readonly number[],
  defaultBudget: number,
  budget: number | null,
  currency: Currency,
  href: (budget: string | null) => string,
): PickerOption[] {
  const fitWord = (n: number) => `${n} ${n === 1 ? "fits" : "fit"}`;
  return [
    ...presets.map((b) => {
      const n = fitCounts(rows, b);
      return {
        key: String(b),
        label: money(b, currency),
        note: fitWord(n.median),
        more: n.placed,
        title: `${money(b, currency)}: ${n.median} ${n.median === 1 ? "archetype fits" : "archetypes fit"} by the median list${n.placed ? `, ${n.placed} more by cheap lists that placed` : ""}`,
        href: href(b === defaultBudget ? null : String(b)),
        active: budget === b,
      };
    }),
    { key: "any", label: "Any", note: `${rows.length} priced`, more: 0, title: `Any budget: all ${rows.length} priced archetypes`, href: href("any"), active: budget === null },
  ];
}
