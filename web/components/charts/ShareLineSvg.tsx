/**
 * One archetype's share of the field by month (server-rendered SVG, no client JS; it replaced the
 * ECharts line). A fixed-height chart that fills its width: the y axis is one small SVG, the plot
 * a second one whose x positions are percentages, so text stays crisp at any width and nothing
 * shifts when the page loads. The line and its area live in a nested SVG stretched to the plot
 * (`preserveAspectRatio="none"`, non-scaling stroke). Shows the shaded band for the selected
 * range, dashed ban markers, gaps for months without data, a `<title>` per month for hover and a
 * full-text `aria-label`. The caller renders the "View as table" fallback. Colours are design
 * tokens (app/globals.css), so dark mode themes itself. Shared chart rule: the line is --ink-2
 * (pinned archetype colours are too light for strokes on paper), `color` only tints the area.
 *
 *   <ShareLineSvg months={["2025-11", …]} values={[5.8, null, …]} name="Burn share"
 *                 highlight={["2026-08", "2026-10"]} marks={banMarks(months, bans)} color="var(--arch-2)" />
 */
import type { ChartMark } from "@/lib/bans";
import { monthLabel } from "@/lib/filters";

const H = 240; // total height (px)
const L = 44; // y-axis column width
const B = 28; // room under the plot for the month labels
const X = 1000; // viewBox width of the stretched line layer

/** Axis top and tick step for a percentage maximum: at most 6 intervals of a round size. */
export function niceTicks(max: number): number[] {
  const m = Math.max(0.5, max);
  const step = [0.25, 0.5, 1, 2, 5, 10, 20, 25, 50].find((s) => m / s <= 6) ?? 50;
  const top = Math.ceil(m / step - 1e-9) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => Number((i * step).toFixed(2)));
}

/** Label every month, quarter, half-year or year, by how many months there are (calendar-aligned). */
export function labelStride(n: number): number {
  return n <= 6 ? 1 : n <= 18 ? 3 : n <= 36 ? 6 : 12;
}

const fmt = (v: number | null) => (v === null ? "no data" : `${v.toFixed(1)}%`);

export default function ShareLineSvg({
  months,
  values,
  name,
  highlight,
  marks = [],
  color = "var(--arch-1)",
  partial = null,
}: {
  months: string[]; // YYYY-MM, oldest first
  values: (number | null)[]; // percent per month; null = no decks that month
  name: string; // e.g. "Burn share"
  highlight?: [string, string]; // selected range, YYYY-MM..YYYY-MM (shaded band)
  marks?: ChartMark[]; // ban-list changes (lib/bans.ts)
  color?: string; // CSS colour of the area under the line (the archetype's pinned colour)
  partial?: string | null; // the month still under way (lib/partial-month.ts): a hollow dot, "so far" in its labels
}) {
  const n = months.length;
  const top = marks.length ? 26 : 16; // room above the plot for the ban labels
  const bottom = H - B;
  const ticks = niceTicks(Math.max(0, ...values.map((v) => v ?? 0)));
  const yMax = ticks[ticks.length - 1];
  const y = (v: number) => bottom - (v / yMax) * (bottom - top);
  // Months are buckets: point i sits in the middle of its column, columns tile the plot.
  const col = 100 / Math.max(1, n);
  const px = (i: number) => (i + 0.5) * col; // percent of the plot width
  const vx = (i: number) => (px(i) / 100) * X; // in the stretched layer's units
  const idx = (m: string) => months.indexOf(m);

  // Runs of consecutive months with data: one line and one area each, so gaps stay visible.
  const runs: number[][] = [];
  values.forEach((v, i) => {
    if (v === null) return;
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else runs.push([i]);
  });
  const pt = (i: number) => `${vx(i).toFixed(1)},${(y(values[i]!) - top).toFixed(1)}`;
  const base = (bottom - top).toFixed(1);
  const showDots = n <= 40;

  const band = highlight ? [idx(highlight[0]), idx(highlight[1])] : null;
  const bandOk = band && band[0] >= 0 && band[1] >= 0;
  const stride = labelStride(n);
  const labelled = months.map((m) => n === 1 || Number(m.slice(5, 7)) % stride === 1 % stride);
  const soFar = (m: string) => (m === partial ? " (so far)" : "");
  const label = `${name} by month: ${values.map((v, i) => `${monthLabel(months[i])}${soFar(months[i])} ${fmt(v)}`).join(", ")}`;

  return (
    <div role="img" aria-label={label} className="flex" style={{ height: H }}>
      <svg width={L} height={H} className="shrink-0 overflow-visible">
        {ticks.map((t) => (
          <text key={t} x={L - 6} y={y(t) + 4} textAnchor="end" className="chart-axis">
            {`${t}%`}
          </text>
        ))}
      </svg>
      <div className="mr-4 min-w-0 flex-1">
        <svg width="100%" height={H} className="block overflow-visible">
          {bandOk && (
            <rect
              x={`${(band[0] * col).toFixed(2)}%`}
              width={`${((band[1] - band[0] + 1) * col).toFixed(2)}%`}
              y={top}
              height={bottom - top}
              fill="var(--sunken)"
            />
          )}
          {ticks.map((t) => (
            <line key={t} x1="0" x2="100%" y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--faint)" : "var(--line)"} />
          ))}
          {/* Line and area, stretched to the plot's width (strokes keep their 2 px). */}
          <svg x="0" y={top} width="100%" height={bottom - top} viewBox={`0 0 ${X} ${bottom - top}`} preserveAspectRatio="none" className="overflow-visible">
            {runs.map((r) =>
              r.length > 1 ? (
                <g key={r[0]}>
                  <path d={`M${vx(r[0]).toFixed(1)},${base} L${r.map(pt).join(" L")} L${vx(r[r.length - 1]).toFixed(1)},${base}Z`} fill={color} opacity={0.15} />
                  <polyline points={r.map(pt).join(" ")} fill="none" stroke="var(--ink-2)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </g>
              ) : null,
            )}
          </svg>
          {marks.map((m) => {
            const i = idx(m.x);
            if (i < 0) return null;
            const p = px(i);
            return (
              <g key={m.x}>
                <line x1={`${p.toFixed(2)}%`} x2={`${p.toFixed(2)}%`} y1={top - 6} y2={bottom} stroke="var(--ban)" strokeDasharray="4 3" strokeWidth={1.5} />
                <text x={`${p.toFixed(2)}%`} y={top - 10} textAnchor={p < 20 ? "start" : p > 80 ? "end" : "middle"} fill="var(--ban)" fontSize={12}>
                  {m.label}
                </text>
              </g>
            );
          })}
          {values.map((v, i) =>
            v !== null && (showDots || (runs.find((r) => r.includes(i))?.length ?? 0) === 1) ? (
              months[i] === partial ? (
                <circle key={months[i]} cx={`${px(i).toFixed(2)}%`} cy={y(v)} r={3.5} fill="var(--bg)" stroke="var(--ink-2)" strokeWidth={1.5} />
              ) : (
                <circle key={months[i]} cx={`${px(i).toFixed(2)}%`} cy={y(v)} r={3.5} fill="var(--ink-2)" stroke="var(--bg)" strokeWidth={1.5} />
              )
            ) : null,
          )}
          {/* Labels: "Jan 2026" from 640 px, "Jan ’26" below (so four fit at 320 px); yearly
              labels show every fourth year on phones. */}
          {months.map((m, i) =>
            labelled[i] ? (
              <g key={m} className={stride === 12 && i % 48 >= 12 ? "max-sm:hidden" : undefined}>
                <text x={`${px(i).toFixed(2)}%`} y={H - 10} textAnchor="middle" className="chart-axis max-sm:hidden">
                  {monthLabel(m)}
                </text>
                <text x={`${px(i).toFixed(2)}%`} y={H - 10} textAnchor="middle" className="chart-axis sm:hidden">
                  {`${monthLabel(m).slice(0, 3)} ’${m.slice(2, 4)}`}
                </text>
              </g>
            ) : null,
          )}
          {/* Hover: one column per month. */}
          {months.map((m, i) => (
            <rect key={m} x={`${(i * col).toFixed(2)}%`} width={`${col.toFixed(2)}%`} y={top} height={bottom - top} fill="transparent">
              <title>{`${monthLabel(m)}${soFar(m)}: ${fmt(values[i])}`}</title>
            </rect>
          ))}
        </svg>
      </div>
    </div>
  );
}
