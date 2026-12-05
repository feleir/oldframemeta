// Date labels for YYYY-MM-DD strings (UTC, no locale dependence).
const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Aug 1" or, with year, "Aug 1, 2026". */
export function dayLabel(d: string | null | undefined, year = false): string {
  if (!d) return "–";
  const [y, m, day] = d.split("-").map(Number);
  return `${M[m - 1]} ${day}${year ? `, ${y}` : ""}`;
}

/** "29 Oct 2026". */
export function dateLabel(d: string | null | undefined): string {
  if (!d) return "–";
  const [y, m, day] = d.split("-").map(Number);
  return `${day} ${M[m - 1]} ${y}`;
}

/** "Aug 1 – Oct 27, 2026" (years shown when they differ). */
export function dayRange(a: string | null, b: string | null): string {
  if (!a || !b) return "–";
  return a.slice(0, 4) === b.slice(0, 4) ? `${dayLabel(a)} – ${dayLabel(b, true)}` : `${dayLabel(a, true)} – ${dayLabel(b, true)}`;
}

/** Short month range label: "Aug–Oct 2026", "Nov 2025 – Jan 2026", "Oct 2026". */
export function monthRangeLabel(from: string, to: string): string {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  if (from === to) return `${M[fm - 1]} ${fy}`;
  if (fy === ty) return `${M[fm - 1]}–${M[tm - 1]} ${ty}`;
  return `${M[fm - 1]} ${fy} – ${M[tm - 1]} ${ty}`;
}
