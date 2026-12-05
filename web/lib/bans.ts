// Ban-list changes as chart markers and short notes.
import type { Ban } from "./queries";

/** A vertical marker on a month axis; `x` is the month (YYYY-MM). */
export interface ChartMark {
  x: string;
  label: string;
}

export function banLabel(b: Ban): string {
  return `${b.card} ${b.change}`;
}

/** One marker per month (in `months`, YYYY-MM) that had ban-list changes. */
export function banMarks(months: string[], list: Ban[]): ChartMark[] {
  const by = new Map<string, string[]>();
  for (const b of list) {
    const m = b.date.slice(0, 7);
    if (!months.includes(m)) continue;
    by.set(m, [...(by.get(m) ?? []), banLabel(b)]);
  }
  return [...by].map(([m, labels]) => ({ x: m, label: labels.join(", ") }));
}
