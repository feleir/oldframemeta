// The data's last month, while it is still going: results keep arriving for weeks, so a month the data
// was loaded in has fewer decks than a whole one, and the charts and the range say "so far". Pure;
// unit-tested in lib/__tests__/partial-month.test.ts. lib/queries/meta.ts dataMonths fills `partial`.

/**
 * Whether `last` (YYYY-MM, the newest month with events) is still under way: the data was loaded
 * (`syncedOn`, YYYY-MM-DD) before that month ended. Without a load date, the newest event
 * (`latest`, YYYY-MM-DD) decides: a month whose events stop more than 3 days before its end is taken
 * as still filling in.
 */
export function isPartialMonth(last: string, latest: string | null, syncedOn: string | null): boolean {
  const [y, m] = last.split("-").map(Number);
  if (!y || !m) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const end = `${last}-${String(days).padStart(2, "0")}`;
  if (syncedOn) return syncedOn < end;
  if (!latest || latest.slice(0, 7) !== last) return false;
  return Number(latest.slice(8, 10)) < days - 3;
}

const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov (so far)" for the partial month, else null: the words a chart label or a range label adds. */
export function soFarLabel(month: string, partial: string | null): string | null {
  return partial && month === partial ? `${M[Number(month.slice(5, 7)) - 1]} (so far)` : null;
}

/** A range label with the partial month named: "Sep–Nov 2026 (Nov so far)", "Nov 2026 (so far)"; unchanged otherwise. */
export function rangeSoFar(label: string, from: string, to: string, partial: string | null): string {
  if (!partial || to !== partial) return label;
  return from === to ? `${label} (so far)` : `${label} (${M[Number(to.slice(5, 7)) - 1]} so far)`;
}
