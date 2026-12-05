// The filter bar's range presets and the short words that say which filters are on (pure; tested in
// lib/__tests__/filter-chips.test.ts). components/FilterBar.tsx shows them as its phone summary, and the archetype
// page's section bar (components/archetype/SectionNav.tsx) in compact form, so the filters stay in view.
//
//   rangePresets("2024-01", "2026-10")                     → [{ label: "1M", from: "2026-10" }, …, { label: "All", from: "2024-01" }]
//   filterChips(f, presets, { last, byRules: false })       → ["3M", "Paper", "64+ players", "Top 8"]
//   filterChips(f, presets, { last, byRules: false, compact: true }) → ["3M", "Paper", "64+", "Top 8"] (defaults left out)
import { addMonths, monthLabel, RULES_FILTER_OPTIONS, type Filters } from "./filters";

export interface RangePreset {
  label: string;
  from: string;
  title: string;
}

/** 1, 3, 6 and 12 months back from the latest month (presets longer than the data left out), then All. */
export function rangePresets(first: string, last: string): RangePreset[] {
  const presetFrom = (n: number) => (addMonths(last, -(n - 1)) < first ? first : addMonths(last, -(n - 1)));
  const presets = [1, 3, 6, 12]
    .filter((n) => n === 1 || addMonths(last, -(n - 2)) > first)
    .map((n) => ({ label: `${n}M`, from: presetFrom(n), title: n === 1 ? "Last month" : `Last ${n} months` }));
  if (monthsCount(first, last) > 12 || !presets.some((p) => p.from === first)) presets.push({ label: "All", from: first, title: "All data" });
  return presets;
}

/**
 * The ranges metasql builds the window tables for (scraper/metasql.py window_ranges, its twin; cases in
 * lib/__tests__/fixtures/window-cases.json): every preset (ending at `last`) and the range before each one
 * (lib/meta-overview.ts previousRange's rule: as long, ending the month before, from `first` at the earliest), as
 * "from..to" keys, sorted.
 */
export function presetWindows(first: string, last: string): string[] {
  const out = new Set<string>();
  for (const p of rangePresets(first, last)) {
    out.add(`${p.from}..${last}`);
    const len = monthsCount(p.from, last);
    const pTo = addMonths(p.from, -1);
    if (pTo >= first) out.add(`${addMonths(p.from, -len) < first ? first : addMonths(p.from, -len)}..${pTo}`);
  }
  return [...out].sort();
}

const monthsCount = (a: string, b: string) => {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (by - ay) * 12 + (bm - am) + 1;
};

/** The preset the filters' range is, if any. */
export const activePreset = (f: Pick<Filters, "from" | "to">, presets: RangePreset[], last: string) =>
  presets.find((p) => f.to === last && f.from === p.from);

/** "Aug – Oct 2026", or one month's name. */
export const rangeText = (f: Pick<Filters, "from" | "to">) => (f.from === f.to ? monthLabel(f.from) : `${monthLabel(f.from)} – ${monthLabel(f.to)}`);

/**
 * What the filters are, in order: range, platform (or Old School rule set), event size, Top 8, region.
 * `compact` leaves out the filters at their default (all platforms, any size) and shortens the size to "64+".
 */
export function filterChips(f: Filters, presets: RangePreset[], o: { last: string; byRules: boolean; compact?: boolean }): string[] {
  const out = [activePreset(f, presets, o.last)?.label ?? rangeText(f)];
  if (o.byRules) {
    const r = RULES_FILTER_OPTIONS.find((x) => x.key === f.rules)?.label;
    if (r || !o.compact) out.push(r ?? "All rule sets");
  } else if (f.platform !== "all" || !o.compact) out.push(f.platform === "all" ? "All platforms" : f.platform === "mtgo" ? "MTGO" : "Paper");
  if (f.minPlayers) out.push(o.compact ? `${f.minPlayers}+` : `${f.minPlayers}+ players`);
  else if (!o.compact) out.push("Any size");
  if (f.top8) out.push("Top 8");
  if (f.country) out.push(f.country);
  return out;
}
