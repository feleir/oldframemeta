// Time buckets for charts and tables: months ("YYYY-MM"), weeks (key = the Monday,
// "YYYY-MM-DD", ISO weeks), quarters ("YYYY-Q1".."YYYY-Q4") or years ("YYYY"). `gran=` in the URL
// switches a view: Premodern offers month (default) and week, Old School quarter (default) and
// year, because its archetypes have a handful of lists a month (PREMODERN_GRANS, OLD_SCHOOL_GRANS).
import { dayLabel } from "./dates";
import { addMonths, monthLabel, monthsBetween, type SearchParams } from "./filters";

export type Gran = "month" | "week" | "quarter" | "year";

/** The granularities a view offers, default first. */
export const PREMODERN_GRANS: readonly Gran[] = ["month", "week"];
export const OLD_SCHOOL_GRANS: readonly Gran[] = ["quarter", "year"];

/** Months a time chart shows at least (the archetype share line, the /trends default). */
export const PLOT_MONTHS = 24;

/**
 * The months plotted for a selected range: the range itself, widened backwards to at least
 * PLOT_MONTHS months, ending at the range end and never before `first` (the first month with
 * data). One rule for every month chart, so an Old School page does not plot eleven years
 * behind a 12-month filter and a 3-month Premodern range still shows two years of context.
 */
export function plotWindow(from: string, to: string, first: string): string[] {
  const back = addMonths(to, -(PLOT_MONTHS - 1));
  const start = back < from ? back : from;
  return monthsBetween(start < first ? first : start, to);
}

/** `gran` from the URL when `allowed` has it, else the default (the first of `allowed`). */
export function parseGran(sp: SearchParams, allowed: readonly Gran[] = PREMODERN_GRANS): Gran {
  const v = Array.isArray(sp.gran) ? sp.gran[0] : sp.gran;
  return allowed.find((g) => g === v) ?? allowed[0];
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Monday of the ISO week containing `date` (YYYY-MM-DD). */
export function weekStart(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return iso(d);
}

/** Quarter of a month or date: "2026-10" → "2026-Q4". */
export function quarterOf(month: string): string {
  return `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5, 7)) / 3)}`;
}

/** A quarter key "YYYY-Qn" or a year key "YYYY" (the Results filter's `period`), else null. */
export function parsePeriod(v: string | undefined | null): { key: string; gran: "quarter" | "year" } | null {
  if (!v) return null;
  if (/^\d{4}-Q[1-4]$/.test(v)) return { key: v, gran: "quarter" };
  if (/^\d{4}$/.test(v)) return { key: v, gran: "year" };
  return null;
}

/** The months (YYYY-MM) a month, quarter or year bucket covers. */
export function periodMonths(key: string, gran: Exclude<Gran, "week">): string[] {
  if (gran === "month") return [key];
  if (gran === "year") return monthsBetween(`${key}-01`, `${key}-12`);
  const first = `${key.slice(0, 4)}-${String(3 * Number(key.slice(6)) - 2).padStart(2, "0")}`;
  return monthsBetween(first, addMonths(first, 2));
}

function lastDay(month: string): string {
  const d = new Date(`${addMonths(month, 1)}-01T00:00:00Z`);
  d.setUTCDate(0);
  return iso(d);
}

/** Bucket keys covering the months `from`..`to`, oldest first. */
export function periodsBetween(from: string, to: string, gran: Gran): string[] {
  const out: string[] = [];
  if (gran === "week") {
    const end = lastDay(to);
    const d = new Date(`${weekStart(`${from}-01`)}T00:00:00Z`);
    for (; iso(d) <= end; d.setUTCDate(d.getUTCDate() + 7)) out.push(iso(d));
    return out;
  }
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    const k = periodOf(m, gran);
    if (out[out.length - 1] !== k) out.push(k);
  }
  return out;
}

/** The bucket a date (YYYY-MM-DD, or a month YYYY-MM except for weeks) falls in. */
export function periodOf(date: string, gran: Gran): string {
  if (gran === "week") return weekStart(date);
  if (gran === "quarter") return quarterOf(date);
  if (gran === "year") return date.slice(0, 4);
  return date.slice(0, 7);
}

/** "Oct 2026"; a week "Oct 26, 2026" (its Monday); "Q4 2026"; "2026". */
export function periodLabel(key: string, gran: Gran): string {
  if (gran === "week") return dayLabel(key, true);
  if (gran === "quarter") return `${key.slice(5)} ${key.slice(0, 4)}`;
  if (gran === "year") return key;
  return monthLabel(key);
}

/** A month's short name: "2026-10" is "Oct". */
export function shortMonth(m: string): string {
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return names[Number(m.slice(5, 7)) - 1];
}

/** Short axis label: "Oct" / "Oct 26" / "Q4" / "2026", with `year` "Oct ’26" / "Oct 26 ’26" / "Q4 ’26". */
export function periodShort(key: string, gran: Gran, year = false): string {
  if (gran === "year") return key;
  const s = gran === "month" ? monthLabel(key).slice(0, 3) : gran === "quarter" ? key.slice(5) : dayLabel(key);
  return year ? `${s} ’${key.slice(2, 4)}` : s;
}

/**
 * A run of buckets in short form, for story text: "Q2–Q4 ’25" within a year, "Q2 ’22–Q1 ’24"
 * across years, "2022–2024"; months and weeks "Oct ’25–Mar ’26" (periodShort with the year).
 * A no-break space keeps each "Q4 ’26" on one line.
 */
export function periodSpan(from: string, to: string, gran: Gran): string {
  const one = (k: string) => periodShort(k, gran, true).replace(" ’", " ’");
  if (from === to) return one(from);
  if (gran === "year") return `${from}–${to}`;
  if (gran === "quarter" && from.slice(0, 4) === to.slice(0, 4)) return `${from.slice(5)}–${one(to)}`;
  return `${one(from)}–${one(to)}`;
}

const dayMs = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);

/** Fractional bucket index of a date (for ban markers), or null when outside `keys`. */
export function periodPosition(keys: string[], date: string, gran: Gran): number | null {
  const i = keys.indexOf(periodOf(date, gran));
  if (i < 0) return null;
  if (gran === "month") return i + ((Number(date.slice(8, 10)) || 15) - 15.5) / 31;
  if (gran === "week") return i + ((dayMs(date) - dayMs(keys[i])) / 86_400_000 - 3) / 7;
  // Quarter or year: the share of the bucket's days before the date, centred on the bucket.
  const months = periodMonths(keys[i], gran);
  const start = dayMs(`${months[0]}-01`);
  const end = dayMs(lastDay(months[months.length - 1])) + 86_400_000;
  const day = date.length >= 10 ? dayMs(date) + 43_200_000 : (start + end) / 2;
  return i + (day - start) / (end - start) - 0.5;
}

/** SQLite expression for the bucket of an ISO text date column. */
export function periodSql(col: string, gran: Gran): string {
  if (gran === "week") return `date(${col}, 'weekday 0', '-6 days')`;
  if (gran === "quarter") return `substr(${col}, 1, 4) || '-Q' || ((CAST(substr(${col}, 6, 2) AS INTEGER) + 2) / 3)`;
  if (gran === "year") return `substr(${col}, 1, 4)`;
  return `substr(${col}, 1, 7)`;
}
