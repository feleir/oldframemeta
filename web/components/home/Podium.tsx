/**
 * Home page podium (tablets and up; phones get ranks 1–3 as table rows instead): the top 3 by
 * share, each with its rank, name, mana symbols, type and median list (Premodern) or decks (Old
 * School), the share as a big figure with its change mark, and a monthly-share sparkline.
 *
 * The big figure is the selected range; the sparkline is the window around it (12 months, or the
 * whole range when longer), on one y-scale for all three, with the selected range shaded. It has
 * no end-point figure, so two periods never sit side by side unexplained; the caption says which
 * is which. Server component, no client JS.
 *
 *   <Podium items={[{ name, href, colors, macro, share, change, cost, decks, monthly }]}
 *           months={window} range={[f.from, f.to]} caption="…" />
 */
import Link from "next/link";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import ChangeChip from "@/components/ui/ChangeChip";
import ColorPips from "@/components/ui/ColorPips";
import { lineColor, niceMax } from "@/components/charts/SmallMultiples";
import { monthLabel } from "@/lib/filters";
import { pct } from "@/lib/format";
import type { Change } from "@/lib/meta-overview";
import { periodShort } from "@/lib/periods";

export interface PodiumItem {
  name: string;
  href: string;
  colors: string | null | undefined;
  macro: string | null;
  share: number;
  change: Change | undefined;
  detail: string; // "median list €377" or "112 decks"
  monthly: (number | null)[]; // share per month of `months`
}

const W = 300;
const H = 44;
const T = 3;
const B = 42;

export default function Podium({ items, months, range, caption }: { items: PodiumItem[]; months: string[]; range: [string, string]; caption: string }) {
  const max = niceMax(Math.max(0.01, ...items.flatMap((p) => p.monthly.map((v) => v ?? 0))));
  const n = months.length;
  const x = (i: number) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => B - (v / max) * (B - T);
  const step = n > 1 ? W / (n - 1) : W;
  const a = months.indexOf(range[0]);
  const b = months.indexOf(range[1]);
  // Shade the selected range unless it is the whole window.
  const band = a >= 0 && b >= 0 && (a > 0 || b < n - 1) ? [Math.max(0, x(a) - step / 2), Math.min(W, x(b) + step / 2)] : null;
  const years = months[0]?.slice(0, 4) !== months[n - 1]?.slice(0, 4);

  return (
    <div className="hidden md:block">
      <ol aria-label="Top 3 archetypes by share of decks" className="grid grid-cols-3 border-t-2 border-rule">
        {items.map((p, i) => {
          const pts = p.monthly.map((v, j) => (v === null ? null : ([x(j), y(v)] as const))).filter((q): q is readonly [number, number] => q !== null);
          const line = pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
          const area = pts.length > 1 ? `M${pts[0][0].toFixed(1)},${B} L${line.replaceAll(" ", " L")} L${pts[pts.length - 1][0].toFixed(1)},${B}Z` : "";
          const values = p.monthly.map((v, j) => `${monthLabel(months[j])} ${v === null ? "no decks" : pct(v)}`).join(", ");
          return (
            <li key={p.name} className={`min-w-0 pt-3 pb-1 ${i ? "border-l border-line pl-4 lg:pl-5" : ""} ${i < 2 ? "pr-4 lg:pr-5" : ""}`}>
              <div className="flex items-start gap-2.5">
                <span aria-hidden="true" className="num font-serif text-[24px] leading-none text-muted lg:text-[26px]">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="sr-only">Rank {i + 1}: </span>
                    <ArchetypeSwatch name={p.name} />
                    <Link prefetch={false} href={p.href} className="link min-w-0 font-serif text-[19px] leading-tight font-semibold lg:text-[21px]">
                      {p.name}
                    </Link>
                    <ColorPips colors={p.colors} size={15} />
                  </p>
                  <p className="meta mt-0.5">{[p.macro && p.macro.charAt(0).toUpperCase() + p.macro.slice(1), p.detail].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="num font-serif text-[30px] leading-none font-semibold lg:text-[34px]">
                    {(100 * p.share).toFixed(1)}
                    <span className="text-[0.6em]">%</span>
                  </p>
                  <p className="mt-1 text-[13.5px]">{p.change ? <ChangeChip delta={p.change.b - p.change.a} significant={p.change.significant} /> : <span className="text-muted">new</span>}</p>
                </div>
              </div>
              {n > 1 && (
                <>
                  <svg
                    viewBox={`0 0 ${W} ${H}`}
                    role="img"
                    aria-label={`${p.name}, monthly share: ${values}`}
                    className="mt-2 block h-9 w-full overflow-visible"
                    preserveAspectRatio="none"
                  >
                    {band && <rect x={band[0].toFixed(1)} y={0} width={(band[1] - band[0]).toFixed(1)} height={B} fill="var(--sunken)" />}
                    <line x1={0} x2={W} y1={B} y2={B} stroke="var(--faint)" vectorEffect="non-scaling-stroke" />
                    {area && <path d={area} fill={lineColor(p.name)} opacity={0.22} />}
                    {pts.length > 1 && (
                      <polyline points={line} fill="none" stroke="var(--ink-2)" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                    )}
                  </svg>
                  <p aria-hidden="true" className="meta mt-0.5 flex justify-between">
                    <span>{periodShort(months[0], "month", years)}</span>
                    <span>{periodShort(months[n - 1], "month", years)}</span>
                  </p>
                </>
              )}
            </li>
          );
        })}
      </ol>
      <p className="meta mt-1.5">{caption}</p>
    </div>
  );
}
