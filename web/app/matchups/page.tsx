// /matchups: how the most played archetypes fare against each other, match by match, from events that
// publish their round pairings (TopDeck.gg). The TOP_N archetypes by matches in the range and filters;
// each cell is the row's match win rate against the column with its 95% interval and the matches behind it
// (lib/matchups.ts). /methodology#matchups explains it; TopDeck's credit is at the foot of the table.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import FilterBar from "@/components/FilterBar";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import PageHeader from "@/components/ui/PageHeader";
import TableScroll from "@/components/ui/TableScroll";
import TopDeckCredit from "@/components/ui/TopDeckCredit";
import { monthRangeLabel } from "@/lib/dates";
import { addMonths, filtersQuery, type SearchParams } from "@/lib/filters";
import { formatLabel, profile } from "@/lib/formats";
import { cellPct, cellRange, matrix, MIN_CELL, TOP_N, type Cell } from "@/lib/matchups";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { archetypes, matchupRecords } from "@/lib/queries";
import { archetypePath, inFormat } from "@/lib/routes";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} matchups`,
    description: `How the most played ${game} Magic: The Gathering archetypes fare against each other: match win rates from paper events with round pairings, with their intervals.`,
  };
}

export default async function MatchupsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, first, last, allMonths, format: fmt } = await pageFilters(sp);
  // No round pairings in this format (Old School: no TopDeck.gg events): the archetypes page instead.
  if (!profile(fmt).matchups) redirect(inFormat("/archetypes", fmt));
  const [archs, rows] = await Promise.all([archetypes(), matchupRecords(f, f.from, f.to)]);
  const byId = new Map(archs.map((a) => [a.id, a]));
  const m = matrix(rows.filter((r) => byId.has(r.a) && byId.has(r.b)));
  const order = m.order.map((id) => byId.get(id)!).filter(Boolean);
  const query = filtersQuery(f);
  // Cells with enough matches to read; when few are, a longer range helps (the last 12 months, as the bar's 12M).
  const readable = order.reduce((n, r) => n + order.filter((c) => m.cell(r.id!, c.id!)?.enough).length, 0);
  const year = addMonths(last, -11) < first ? first : addMonths(last, -11);
  const longer = readable < order.length && f.from > year ? `/matchups?${filtersQuery({ ...f, from: year, to: last })}` : null;

  return (
    <div>
      <FilterBar path="/matchups" filters={f} months={allMonths} summary={false} />
      <PageHeader kicker={<>Matchups · {formatLabel(fmt)}</>} title="Matchups">
        How the {TOP_N} archetypes with the most matches in {monthRangeLabel(f.from, f.to)} fare against each other, from paper events that publish
        their round pairings. Each cell is the row&apos;s match win rate against the column, its 95% interval and the matches behind it.{" "}
        <Link prefetch={false} className="link" href="/methodology#matchups">
          How it works
        </Link>{" "}
        ·{" "}
        <Link prefetch={false} className="link" href={`/archetypes?${query}`}>
          Archetypes
        </Link>
      </PageHeader>

      {order.length < 2 ? (
        <p className="panel mt-6 pt-3 text-ink-2">
          {f.platform === "mtgo"
            ? "MTGO publishes no pairings: matchups come from paper events only. Set the platform to All or Paper."
            : "Too few matches between known archetypes in this range. Try a longer range or fewer filters."}
        </p>
      ) : (
        <>
          {longer && (
            <p className="mt-4 text-[14px] text-ink-2">
              Most matchups have under {MIN_CELL} matches in this range.{" "}
              <Link prefetch={false} className="link" href={longer}>
                The last 12 months
              </Link>{" "}
              fill more cells.
            </p>
          )}
          <TableScroll label="Matchup table" className="relative mt-6">
            <table className="data-table text-[13px]">
              <caption className="sr-only">
                Match win rate of each row archetype against each column archetype, {monthRangeLabel(f.from, f.to)}; columns are numbered as the rows
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 z-10 bg-[var(--bg)] pr-2 text-left">
                    <span className="micro">Row vs column</span>
                  </th>
                  {order.map((a, i) => (
                    <th key={a.slug} scope="col" className="min-w-[3.6rem] px-1 text-center" title={a.name}>
                      <span className="flex flex-col items-center gap-0.5">
                        <ArchetypeSwatch name={a.name} />
                        <span className="num">{i + 1}</span>
                        {/* The name too, cut to the column (whole in the title and for screen readers), not only a number and a colour. */}
                        <span aria-hidden="true" className="block max-w-[3.4rem] truncate text-[11px] leading-tight font-normal text-ink-2">
                          {a.name}
                        </span>
                        <span className="sr-only">{a.name}</span>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {order.map((row, i) => (
                  <tr key={row.slug}>
                    <th scope="row" className="sticky left-0 z-10 max-w-[9.5rem] bg-[var(--bg)] py-1.5 pr-2 text-left font-normal sm:max-w-none">
                      <span className="flex items-center gap-x-1.5">
                        <span className="num w-4 shrink-0 text-right text-muted">{i + 1}</span>
                        <ArchetypeSwatch name={row.name} />
                        <Link prefetch={false} className="link truncate" href={`${archetypePath(row.slug, query)}#matchups-h`}>
                          {row.name}
                        </Link>
                      </span>
                      <span className="block pl-[1.4rem] text-[11.5px] text-muted">{(m.matches.get(row.id!) ?? 0).toLocaleString("en")} matches</span>
                    </th>
                    {order.map((col) => (
                      <td key={col.slug} className="px-1 py-1.5 text-center align-middle">
                        <CellView c={m.cell(row.id!, col.id!)} row={row.name} col={col.name} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
          <div className="mt-3 max-w-[80ch] space-y-2 text-[13px] text-muted">
            <p>
              {m.total.toLocaleString("en")} matches between two decks of a known archetype in this range. A rate in semibold on a tint is above or below
              50% beyond chance (its interval leaves 50% out). Under {MIN_CELL} matches only the count shows, greyed. The diagonal is the mirror: always one
              win and one loss for the archetype, so it shows only how often it happened. Draws are left out of the rates; top-cut matches count like Swiss
              ones. MTGO publishes no pairings, so these are paper events only.
            </p>
            <TopDeckCredit />
          </div>
        </>
      )}
    </div>
  );
}

/** One cell: the rate with its interval and matches; greyed n under MIN_CELL; the mirror on the diagonal. */
/** "4 wins, 3 losses, 1 draw": the record the cell's tooltip shows, as words for screen readers. */
const record = (c: Cell) => `${c.wins} wins, ${c.losses} losses${c.draws ? `, ${c.draws} draws` : ""}`;

function CellView({ c, row, col }: { c: Cell | undefined; row: string; col: string }) {
  if (!c || (!c.matches && !c.draws))
    return (
      <>
        <span className="text-faint" aria-hidden="true">
          ·
        </span>
        <span className="sr-only">not played</span>
      </>
    );
  if (c.mirror)
    return (
      <span className="block rounded-[3px] bg-sunken px-1 py-1 text-[11.5px] leading-tight text-muted" title={`${row} mirror: ${c.matches} matches`}>
        mirror
        <span className="num block">{c.matches}</span>
      </span>
    );
  if (!c.enough)
    return (
      <span className="num text-[12.5px] text-muted" title={`${row} vs ${col}: ${c.wins}–${c.losses}${c.draws ? `–${c.draws}` : ""}, too few matches to read`}>
        n={c.matches}
        <span className="sr-only">
          {" "}
          matches, {record(c)}, too few to read
        </span>
      </span>
    );
  const beyond = c.lo > 0.5 ? "up" : c.hi < 0.5 ? "down" : null;
  return (
    <span
      className={`block rounded-[3px] px-1 py-1 leading-tight ${beyond === "up" ? "bg-[var(--up-bg)]" : beyond === "down" ? "bg-[var(--down-bg)]" : ""}`}
      title={`${row} vs ${col}: ${cellPct(c.p)} of ${c.matches} matches (${c.wins}–${c.losses}${c.draws ? `, ${c.draws} drawn` : ""}); 95% interval ${cellRange(c)}`}
    >
      <span className={`num relative inline-flex items-center justify-center gap-1 text-[14px] ${beyond ? "font-semibold text-ink" : "text-ink-2"}`}>
        {/* Up or down beyond chance in a CSS shape too, not only the cell's red or green (globals.css .chg-up/.chg-down). */}
        {beyond ? <span aria-hidden="true" className={`chg ${beyond === "up" ? "chg-up" : "chg-down"}`} /> : null}
        {cellPct(c.p)}
        {beyond ? <span className="sr-only">{beyond === "up" ? ", favoured beyond chance" : ", unfavoured beyond chance"}</span> : null}
      </span>
      <span className="num block text-[12px] whitespace-nowrap text-muted">{cellRange(c)}</span>
      <span className="num block text-[12px] text-muted">
        n={c.matches}
        <span className="sr-only"> matches, {record(c)}</span>
      </span>
    </span>
  );
}
