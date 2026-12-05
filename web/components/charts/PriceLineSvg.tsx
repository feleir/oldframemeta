/**
 * A card's price over time (server-rendered SVG, no client JS), in the style of ShareLineSvg: a
 * fixed-height chart that fills its width, the y axis as its own SVG so text stays crisp, the line
 * in a stretched layer with a non-scaling stroke, a `<title>` per point and a full-text aria-label.
 * Dates sit on a time scale (daily snapshots, then weekly ones further back).
 */
import { dateLabel } from "@/lib/dates";
import { priceTicks } from "@/lib/price-ticks";

const H = 180;
const L = 52;
const B = 26;
const X = 1000;

const day = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;

export default function PriceLineSvg({ points, label, money }: { points: { date: string; price: number }[]; label: string; money: (x: number) => string }) {
  const top = 12;
  const bottom = H - B;
  const max = Math.max(...points.map((p) => p.price));
  const min = Math.min(...points.map((p) => p.price));
  // Ticks from a floor near the minimum, so a €40–€46 card does not draw a flat line at the top.
  const span = Math.max(max - min, max * 0.1, 0.01);
  const ticks = priceTicks(Math.max(0, min - span * 0.25), max);
  const floor = ticks[0];
  const yTop = ticks[ticks.length - 1];
  const y = (v: number) => bottom - ((v - floor) / (yTop - floor || 1)) * (bottom - top);
  const d0 = day(points[0].date);
  const d1 = day(points[points.length - 1].date);
  const x = (d: string) => (d1 === d0 ? 50 : ((day(d) - d0) / (d1 - d0)) * 100);
  const path = points.map((p, i) => `${i ? "L" : "M"}${(x(p.date) * X) / 100},${y(p.price)}`).join(" ");
  const aria = `${label}: ${points.map((p) => `${dateLabel(p.date)} ${money(p.price)}`).join(", ")}`;
  const xLabels = [points[0], points[Math.floor((points.length - 1) / 2)], points[points.length - 1]].filter((p, i, a) => a.findIndex((q) => q.date === p.date) === i);
  return (
    <div role="img" aria-label={aria} className="flex" style={{ height: H }}>
      <svg width={L} height={H} aria-hidden="true" className="shrink-0">
        {ticks.map((t) => (
          <text key={t} x={L - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" className="chart-axis">
            {money(t)}
          </text>
        ))}
      </svg>
      <svg className="min-w-0 flex-1" height={H} aria-hidden="true" overflow="visible">
        {ticks.map((t) => (
          <line key={t} x1="0" x2="100%" y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
        ))}
        <svg x="0" y="0" width="100%" height={H} viewBox={`0 0 ${X} ${H}`} preserveAspectRatio="none" overflow="visible">
          <path d={path} fill="none" stroke="var(--ink-2)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
        {points.map((p) => (
          <circle key={p.date} cx={`${x(p.date)}%`} cy={y(p.price)} r={points.length > 40 ? 0 : 2.5} fill="var(--ink-2)">
            <title>{`${dateLabel(p.date)}: ${money(p.price)}`}</title>
          </circle>
        ))}
        {xLabels.map((p, i) => (
          <text
            key={p.date}
            x={`${x(p.date)}%`}
            y={H - 6}
            textAnchor={xLabels.length === 1 ? "middle" : i === 0 ? "start" : i === xLabels.length - 1 ? "end" : "middle"}
            className="chart-axis"
          >
            {dateLabel(p.date)}
          </text>
        ))}
      </svg>
    </div>
  );
}
