// Deck evolution as an HTML table (server component): rows = cards grouped Moving / Flex / Core,
// columns = periods (months, weeks, quarters or years) with n (lists) under each, cells = % of lists (or average copies when played),
// printed as numbers on a sequential ramp, each linking to the lists behind it. Periods with fewer
// than EVO.thinLists lists show hatched cells without a number (1 of 2 lists is not "50%"); they
// still link to their lists, and n stays in the column head.
import Link from "next/link";
import CardLink from "@/components/CardLink";
import CardHover from "@/components/CardHover";
import { shortMonth } from "@/lib/periods";
import ChangeChip from "@/components/ui/ChangeChip";
import { Arrow, BanMark } from "@/components/ui/Glyph";
import type { GameFormat } from "@/lib/formats";
import { EVO, HEAT_STEPS, heatStep, type EvoRow, type Evolution } from "@/lib/evolution";
import type { Gran } from "@/lib/periods";
import type { CardInfo } from "@/lib/queries";

export type HeatMode = "pct" | "avg";

// Thin periods' cells: fine diagonal hairlines in the line colour (both themes), no number.
const HATCH = { backgroundImage: "repeating-linear-gradient(135deg, var(--line) 0 1.5px, transparent 1.5px 5px)" };

export interface HeatBan {
  month: string; // the period key (YYYY-MM for months)
  label: string; // "Parallax Tide banned (18 Jan 2026)"
}

export default function CardHeatmap({
  evo,
  mode,
  info,
  bans,
  cellHref,
  showCore,
  caption,
  monthName,
  short = shortMonth,
  unit = "month",
  maxRows,
  format = "premodern",
}: {
  evo: Evolution;
  mode: HeatMode;
  info: Map<string, CardInfo>;
  bans: HeatBan[];
  cellHref: (month: string, row: EvoRow) => string;
  showCore: boolean;
  caption: string;
  monthName: (m: string) => string;
  short?: (m: string) => string; // column label (default: month abbreviation)
  unit?: Gran;
  maxRows?: number; // the first rows only, Moving then Flex then Core (EvolutionView links to the rest)
  format?: GameFormat; // card links open in this format
}) {
  const { months, lists } = evo;
  const banBy = new Map<string, string[]>();
  for (const b of bans) banBy.set(b.month, [...(banBy.get(b.month) ?? []), b.label]);
  const cols = months.length + 2;
  // With thirds of the lists (Old School quarters) rows are grouped and compared on those.
  const thirds = !!evo.blocks;
  const firstM = thirds ? "the first third of the lists" : evo.firstIdx >= 0 ? short(months[evo.firstIdx]) : "";
  const lastM = thirds ? "the last third" : evo.lastIdx >= 0 ? short(months[evo.lastIdx]) : "";
  const every = thirds ? "third of the lists" : unit;
  // What "Moving" measures: the spread between a row's highest and lowest point, any two of them, not
  // the first → last change in the last column (a card can swing 25 points and end where it began).
  const movingNote = thirds
    ? `highest and lowest third of the lists ${EVO.moving}+ points apart`
    : `highest and lowest ${unit} ${EVO.moving}+ points apart, ${firstM}–${lastM} (${unit}s with ${evo.rules.minLists}+ lists)`;
  // The year over the columns (not for years: the column heads are the years).
  const years: { y: string; span: number }[] = [];
  if (unit !== "year")
    for (const m of months) {
      const y = m.slice(0, 4);
      if (years.length && years[years.length - 1].y === y) years[years.length - 1].span += 1;
      else years.push({ y, span: 1 });
    }
  const dim = evo.rules.dimLists;

  const row = (r: EvoRow) => {
    const c = r.oracle_id ? info.get(r.oracle_id) : undefined;
    return (
      <tr key={r.key}>
        <th
          scope="row"
          className="sticky left-0 z-10 max-w-[120px] truncate bg-bg pr-2 text-left text-xs font-medium whitespace-nowrap text-ink sm:max-w-[190px] sm:text-[13px]"
        >
          <CardHover image={c?.image_normal ?? null} alt={r.name}>
            {c?.image_small ? (
              <img src={c.image_small} alt="" width={18} height={25} loading="lazy" className="mr-1.5 hidden h-[25px] w-[18px] rounded-[2px] object-cover align-middle sm:inline-block" />
            ) : null}
            {r.oracle_id ? (
              <CardLink name={r.name} format={format} tone="inherit" title={r.name} />
            ) : (
              <span title={`${r.name} (name not matched to Scryfall)`}>{r.name}</span>
            )}
          </CardHover>
        </th>
        {r.cells.map((cell, i) => {
          const m = months[i];
          const ban = banBy.has(m) ? " border-l-2 border-dashed border-l-ban" : "";
          if (cell.pct === null)
            return (
              <td key={m} className={`heat-td text-muted${ban}`}>
                <span aria-label={`${monthName(m)}: no lists`}>–</span>
              </td>
            );
          if (lists[i] < EVO.thinLists) {
            const thin = `${r.name}, ${monthName(m)}: in ${cell.playing} of ${lists[i]} ${lists[i] === 1 ? "list" : "lists"}, too few for a percentage`;
            return (
              <td key={m} className={`heat-td heat-cell heat-0 text-muted${ban}`} style={HATCH}>
                <Link prefetch={false} rel="nofollow" href={cellHref(m, r)} aria-label={`${thin}. Open these lists`} title={thin} />
              </td>
            );
          }
          const v = mode === "pct" ? cell.pct : cell.avg;
          const step = v === null ? 0 : heatStep(v, mode === "pct" ? 100 : 4);
          const text = v === null ? "·" : mode === "pct" ? Math.round(v).toString() : v.toFixed(1);
          const desc =
            mode === "pct"
              ? `${r.name}, ${monthName(m)}: ${Math.round(cell.pct)}% of ${lists[i]} lists (${cell.playing}). Open these lists`
              : `${r.name}, ${monthName(m)}: ${cell.avg === null ? "not played" : `${cell.avg.toFixed(1)} copies on average in ${cell.playing} lists`}. Open these lists`;
          return (
            <td key={m} className={`heat-td heat-cell ${HEAT_STEPS[step]}${ban}${evo.reliable[i] ? "" : " heat-dim"}`}>
              <Link prefetch={false} rel="nofollow" href={cellHref(m, r)} aria-label={desc} title={desc.replace(". Open these lists", "")}>
                {text}
              </Link>
            </td>
          );
        })}
        <td className="pl-2 whitespace-nowrap">
          {r.change === null ? (
            <span className="text-xs text-muted">–</span>
          ) : (
            // Points of lists, first → last period; ▲/▼ only beyond chance (EvoRow.significant), else ■.
            <ChangeChip
              delta={r.change}
              unit=""
              digits={0}
              significant={r.significant}
              title={r.first !== null && r.last !== null ? `${Math.round(r.first)}% in ${firstM} → ${Math.round(r.last)}% in ${lastM}` : undefined}
            />
          )}
        </td>
      </tr>
    );
  };

  const groupHead = (title: string, note: string) => (
    <tr>
      <th scope="colgroup" colSpan={cols} className="pt-3 pb-1 text-left text-xs font-semibold text-ink">
        <span className="sticky left-0 inline-block bg-bg pr-2">
          {title} <span className="font-normal text-muted">· {note}</span>
        </span>
      </th>
    </tr>
  );

  const { moving, flex, core } = evo.rows;
  const max = maxRows ?? Infinity;
  const shownMoving = moving.slice(0, max);
  const shownFlex = flex.slice(0, Math.max(0, max - shownMoving.length));
  const shownCore = showCore ? core.slice(0, Math.max(0, max - shownMoving.length - shownFlex.length)) : [];
  const shown = (all: EvoRow[], some: EvoRow[]) => (some.length < all.length ? `, ${some.length} shown` : "");
  return (
    <table className="min-w-[720px] border-separate border-spacing-[2px] text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        {years.length > 0 && (
          <tr>
            <td className="sticky left-0 z-10 bg-bg" />
            {years.map((y) => (
              <th key={y.y} scope="colgroup" colSpan={y.span} className="border-b border-line px-0.5 text-left font-mono text-[12px] font-medium text-muted">
                {y.y}
              </th>
            ))}
            <td />
          </tr>
        )}
        <tr>
          <th scope="col" className="sticky left-0 z-10 bg-bg text-left font-mono text-[12px] font-medium tracking-[.06em] text-muted uppercase">
            Card
          </th>
          {months.map((m, i) => {
            const ban = banBy.get(m);
            return (
              <th key={m} scope="col" className="px-0 py-0.5 text-center font-mono text-[12px] font-medium tracking-[.04em] uppercase">
                <span className="block text-ink-2">
                  {short(m)}
                  {ban && (
                    <span title={ban.join("; ")} className="ml-0.5 text-ban">
                      <BanMark />
                      <span className="sr-only"> (ban-list change: {ban.join("; ")})</span>
                    </span>
                  )}
                </span>
                <small
                  className={`num block font-sans text-[12px] font-normal tracking-normal normal-case ${lists[i] < dim ? "text-muted" : "text-ink-2"}`}
                  title={`${lists[i]} card lists${lists[i] < dim ? ` (under ${dim}: read with care)` : ""}`}
                >
                  n={lists[i]}
                </small>
              </th>
            );
          })}
          <th scope="col" className="pl-2 text-left font-mono text-[12px] font-medium tracking-[.04em] whitespace-nowrap text-muted uppercase">
            {thirds ? (
              <span title="The first third of the lists to the last third">
                1st
                <Arrow className="mx-px" />
                last third
              </span>
            ) : (
              <>
                {firstM}
                <Arrow className="mx-px" />
                {lastM}
              </>
            )}
          </th>
        </tr>
      </thead>
      {shownMoving.length > 0 && (
        <tbody>
          {groupHead("Moving", `${movingNote}${shown(moving, shownMoving).replace(",", " ·")}`)}
          {shownMoving.map(row)}
        </tbody>
      )}
      {shownFlex.length > 0 && (
        <tbody>
          {groupHead("Flex slots", `${flex.length} card${flex.length === 1 ? "" : "s"}${shown(flex, shownFlex)}`)}
          {shownFlex.map(row)}
        </tbody>
      )}
      {shownCore.length > 0 && (
        <tbody>
          {groupHead("Core", `in at least ${EVO.core}% of lists every ${every} · ${core.length} cards${shown(core, shownCore)}`)}
          {shownCore.map(row)}
        </tbody>
      )}
    </table>
  );
}

/** Core cards collapsed to chips (shown under the table), with a link that expands them to rows. */
export function CoreChips({
  rows,
  href,
  expanded,
  unit = "month",
  thirds = false,
  format = "premodern",
}: {
  rows: EvoRow[];
  href: string;
  expanded: boolean;
  unit?: Gran;
  thirds?: boolean; // grouped on thirds of the lists (Old School quarters)
  format?: GameFormat; // card links open in this format
}) {
  const every = thirds ? "third of the lists" : unit;
  if (!rows.length) return null;
  return (
    <div className="pt-2 pb-3">
      <p className="mb-1.5 text-[13px] font-semibold text-ink">
        Core <span className="font-normal text-muted">· in at least {EVO.core}% of lists every {every} · {rows.length} cards ·{" "}
          <Link prefetch={false} href={href} className="link">
            {expanded ? "collapse to chips" : "show as rows"}
          </Link>
        </span>
      </p>
      {!expanded && (
        <ul className="flex flex-wrap gap-1" aria-label="Core cards">
          {rows.map((r) => (
            <li key={r.key} className="rounded-[3px] border border-line px-2 py-0.5 text-[13px]">
              {r.oracle_id ? (
                <CardLink name={r.name} format={format} tone="inherit" />
              ) : (
                r.name
              )}{" "}
              <span className="num text-muted" title={`lowest inclusion in a ${every}`}>
                {Math.floor(r.min)}%+
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
