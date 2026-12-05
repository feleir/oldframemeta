/**
 * Small multiples of monthly share (server-rendered SVG, no client JS). Replaces the stacked area chart.
 * One titled panel per archetype, the same y-scale in every panel by default (`scale="own"` for each
 * panel's own scale), dashed ban-date markers, the latest value printed with its period ("Oct 8.1%": the
 * last bucket that is neither thin nor still under way, the same one for every panel, `headline`), and
 * a "View as table" fallback.
 * Coordinates are rounded to 0.1 (one unit is ~0.5 px): a 24-month page has 12 panels × 24 hover rects.
 * Shared chart rule: the line is --ink-2 over an area tinted with the archetype colour. The axis text
 * is HTML (mono 12 px) beside and under a stretched plot, so it never renders below 12 px on phones.
 *
 *   <SmallMultiples months={["2025-11", …]} panels={[{ name, href, values: [0.07, …] }]} bans={banList} />
 */
import Link from "next/link";
import TableScroll from "@/components/ui/TableScroll";
import { archetypeColorVar, isPinned } from "@/lib/archetype-colors";
import { periodLabel, periodPosition, periodShort, type Gran } from "@/lib/periods";
import { pct } from "@/lib/format";
import type { Ban } from "@/lib/queries";

export interface Panel {
  name: string;
  href?: string;
  values: (number | null)[]; // share 0..1 per month; null = no decks that month
}

// Plot coordinates (the SVG is stretched to the panel at a fixed 66 px height; strokes do not scale).
const W = 220;
const L = 28; // left edge of the plot in the viewBox
const R = 6;
const T = 8;
const B = 74; // baseline y
const AXIS = 34; // px: the HTML y-axis column beside the plot

/**
 * The bucket every panel's headline figure reads: the last one with decks that is neither thin (`weak`)
 * nor still under way (`partial`, the month the data was loaded in); failing that, the last with decks.
 */
export function headlineIndex(totals: number[], weak: boolean[], partial: boolean[] = []): number {
  const i = totals.findLastIndex((t, j) => t > 0 && !weak[j] && !partial[j]);
  return i >= 0 ? i : totals.findLastIndex((t) => t > 0);
}

/** Round a share maximum up to a readable axis top (fractions). */
export function niceMax(x: number): number {
  const steps = [0.02, 0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1];
  return steps.find((s) => s >= x) ?? 1;
}

/** Area tint: the pinned archetype colour, or the neutral grey. Lines are always --ink-2 (the shared
 *  chart rule: pinned colours are too light for 2 px strokes on paper; the swatch names the colour). */
export function lineColor(name: string): string {
  return isPinned(name) ? archetypeColorVar(name) : "var(--arch-0)";
}

export default function SmallMultiples({
  months,
  panels,
  bans = [],
  scale = "same",
  columns = 4,
  caption,
  gran = "month",
  weak = [],
  partial = [],
  headline,
}: {
  months: string[]; // bucket keys: months, or week Mondays when gran = "week"
  gran?: Gran;
  weak?: boolean[]; // buckets with too few decks: shaded, read with care
  partial?: boolean[]; // buckets still under way (the month the data was loaded in): shaded, "so far"
  headline?: number; // the bucket of the printed figure, the same in every panel (headlineIndex); default: each panel's last full one
  panels: Panel[];
  bans?: Ban[];
  scale?: "same" | "own";
  columns?: 3 | 4;
  caption?: string;
}) {
  const shared = niceMax(Math.max(0.01, ...panels.flatMap((p) => p.values.map((v) => v ?? 0))));
  const n = months.length;
  const x = (i: number) => L + (n === 1 ? (W - L - R) / 2 : (i / (n - 1)) * (W - L - R));
  const marks = bans
    .map((b) => ({ b, i: periodPosition(months, b.date, gran) }))
    .filter((m): m is { b: Ban; i: number } => m.i !== null)
    .map(({ b, i }) => ({ x: x(Math.max(0, Math.min(n - 1, i))), label: `${b.card} ${b.change} (${b.date})` }));
  const label = (m: string) => periodLabel(m, gran);
  const range = `${label(months[0])} to ${label(months[n - 1])}`;
  const step = (W - L - R) / Math.max(1, n - 1);
  const years = months[0]?.slice(0, 4) !== months[n - 1]?.slice(0, 4);
  const grid = columns === 3 ? "sm:grid-cols-3" : "sm:grid-cols-3 lg:grid-cols-4";

  return (
    <div>
      <div className={`grid grid-cols-2 gap-x-4 gap-y-3 sm:gap-x-5 ${grid}`}>
        {panels.map((p) => {
          const max = scale === "own" ? niceMax(Math.max(0.005, ...p.values.map((v) => v ?? 0))) : shared;
          const y = (v: number) => B - (v / max) * (B - T);
          const pts = p.values.map((v, i) => (v === null ? null : ([x(i), y(v)] as const)));
          const drawn = pts.filter((q): q is readonly [number, number] => q !== null);
          // The headline value is the latest bucket with enough decks (a partial last week would mislead).
          const lastFull = p.values.findLastIndex((v, i) => v !== null && !weak[i] && !partial[i]);
          const lastIdx = headline !== undefined ? headline : lastFull >= 0 ? lastFull : p.values.findLastIndex((v) => v !== null);
          const firstIdx = p.values.findIndex((v) => v !== null);
          const latest = lastIdx >= 0 ? (p.values[lastIdx] ?? null) : null;
          const color = lineColor(p.name);
          const area = drawn.length
            ? `M${drawn[0][0].toFixed(1)},${B} ${drawn.map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`).join(" ")} L${drawn[drawn.length - 1][0].toFixed(1)},${B}Z`
            : "";
          const aria = `${p.name} share by ${gran}, ${range}${
            firstIdx >= 0 && latest !== null ? `, from ${pct(p.values[firstIdx])} to ${pct(latest)}` : ""
          }${scale === "same" ? `; axis 0–${pct(max, 0)}` : ""}`;
          const half = max / 2;
          return (
            <figure key={p.name} className="m-0 min-w-0">
              <figcaption className="flex items-center gap-1.5 text-[13px]">
                <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: archetypeColorVar(p.name) }} />
                {p.href ? (
                  <Link prefetch={false} href={p.href} className="truncate font-semibold text-ink hover:underline">
                    {p.name}
                  </Link>
                ) : (
                  <b className="truncate">{p.name}</b>
                )}
                <span className="num ml-auto shrink-0 text-ink-2" title={lastIdx >= 0 ? `Share in ${label(months[lastIdx])}` : undefined}>
                  {headline !== undefined && lastIdx >= 0 && <span className="mr-1 text-[12px] text-muted">{periodShort(months[lastIdx], gran)}</span>}
                  {pct(latest)}
                </span>
              </figcaption>
              {/* Axis text is HTML beside and under the plot (not SVG text), so it renders at 12 px
                  whatever the panel's width; the plot itself scales with the column. */}
              <div role="img" aria-label={aria} className="relative mt-1">
                <div aria-hidden="true" className="absolute top-0 left-0 font-mono text-[12px] leading-none text-muted" style={{ width: AXIS, height: "100%" }}>
                  {[0, half, max].map((g) => (
                    <span key={g} className="absolute right-1.5 -translate-y-1/2" style={{ top: `${((100 * y(g)) / B).toFixed(1)}%` }}>
                      {`${(100 * g).toFixed(g && 100 * g < 1 ? 1 : 0)}%`}
                    </span>
                  ))}
                </div>
              <svg viewBox={`${L} 0 ${W - L} ${B}`} width="100%" aria-hidden="true" preserveAspectRatio="none" className="block h-[66px] overflow-visible" style={{ marginLeft: AXIS, width: `calc(100% - ${AXIS}px)` }}>
                {weak.map((w, i) =>
                  w || partial[i] ? <rect key={`w${i}`} x={Math.max(L, x(i) - step / 2).toFixed(1)} y={T} width={Math.min(step, W - R - Math.max(L, x(i) - step / 2)).toFixed(1)} height={B - T} fill="var(--sunken)" /> : null,
                )}
                {[0, half, max].map((g) => (
                  <line key={g} x1={L} x2={W - R} y1={y(g).toFixed(1)} y2={y(g).toFixed(1)} stroke={g === 0 ? "var(--faint)" : "var(--line)"} vectorEffect="non-scaling-stroke" />
                ))}
                {marks.map((m) => (
                  <line key={m.label} x1={m.x.toFixed(1)} x2={m.x.toFixed(1)} y1={T - 4} y2={B} stroke="var(--ban)" strokeDasharray="3 3" strokeWidth={1.5} vectorEffect="non-scaling-stroke">
                    <title>{m.label}</title>
                  </line>
                ))}
                {area && <path d={area} fill={color} opacity={0.18} />}
                {drawn.length > 1 && (
                  <polyline
                    points={drawn.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(" ")}
                    fill="none"
                    stroke="var(--ink-2)"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {/* The latest value: a zero-length round-capped line stays a round dot when the plot stretches. */}
                {lastIdx >= 0 && pts[lastIdx] && (
                  <line
                    x1={pts[lastIdx]![0].toFixed(1)}
                    x2={pts[lastIdx]![0].toFixed(1)}
                    y1={pts[lastIdx]![1].toFixed(1)}
                    y2={pts[lastIdx]![1].toFixed(1)}
                    stroke="var(--ink-2)"
                    strokeWidth={6}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {p.values.map((v, i) => (
                  <rect key={months[i]} x={(x(i) - step / 2).toFixed(1)} y={T} width={step.toFixed(1)} height={B - T} fill="transparent">
                    <title>{`${label(months[i])}: ${v === null ? "no decks" : pct(v)}${partial[i] ? " (so far)" : weak[i] ? " (few decks)" : ""}`}</title>
                  </rect>
                ))}
              </svg>
              </div>
              <p aria-hidden="true" className="mt-1 flex justify-between gap-1 font-mono text-[12px] leading-none text-muted" style={{ marginLeft: AXIS }}>
                <span>{periodShort(months[0], gran, years)}</span>
                {n > 1 && <span>{`${periodShort(months[n - 1], gran, years)}${partial[n - 1] ? " (so far)" : ""}`}</span>}
              </p>
            </figure>
          );
        })}
      </div>
      <details className="mt-4 text-[14px]">
        <summary className="inline-flex min-h-8 cursor-pointer items-center text-ink underline decoration-1 underline-offset-[3px]">View as table</summary>
        <TableScroll label={`${caption ?? "Share by period"}, scrolls sideways`} className="mt-2">
          <table className="data-table text-[13px]">
            {caption && <caption className="sr-only">{caption}</caption>}
            <thead>
              <tr>
                <th scope="col" className="pr-2">
                  Archetype
                </th>
                {months.map((m) => (
                  <th key={m} scope="col" className="px-2 text-right">
                    {label(m)}
                    {partial[months.indexOf(m)] ? " (so far)" : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {panels.map((p) => (
                <tr key={p.name}>
                  <th scope="row" className="py-1 pr-2 text-left font-semibold whitespace-nowrap">
                    {p.name}
                  </th>
                  {p.values.map((v, i) => (
                    <td key={months[i]} className={`num px-2 py-1 text-right ${weak[i] || partial[i] ? "text-muted" : ""}`}>
                      {pct(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </details>
    </div>
  );
}
