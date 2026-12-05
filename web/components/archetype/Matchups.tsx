/**
 * "Matchups" on the archetype page: its best and worst matchups in the range (lib/matchups.ts), from paper
 * events with round pairings (TopDeck.gg), each with its rate, interval and matches; only cells with
 * MIN_CELL or more matches. Links to the full table on /matchups with the same filters. Server component.
 *
 *   <Matchups data={data.matchups} name={arch.name} query={query} />
 */
import Link from "next/link";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import Section from "@/components/ui/Section";
import TopDeckCredit from "@/components/ui/TopDeckCredit";
import { Arrow } from "@/components/ui/Glyph";
import { cellPct, cellRange, MIN_CELL, type Cell } from "@/lib/matchups";
import { archetypePath } from "@/lib/routes";

const SHOWN = 3;

export default function Matchups({
  data,
  name,
  query,
  bare = false,
}: {
  data: { cells: Cell[]; mirror: Cell | null; thin: number; names: Map<number, { name: string; slug: string }> } | null;
  name: string;
  query: string;
  bare?: boolean;
}) {
  if (!data || (!data.cells.length && !data.mirror && !data.thin)) return null;
  const archs = data.names;
  const cells = data.cells.filter((c) => archs.has(c.b));
  const best = cells.filter((c) => c.p > 0.5).slice(0, SHOWN);
  const worst = cells
    .filter((c) => c.p < 0.5)
    .slice(-SHOWN)
    .reverse();
  const row = (c: Cell) => {
    const a = archs.get(c.b)!;
    const beyond = c.lo > 0.5 || c.hi < 0.5;
    return (
      <li key={c.b} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 text-[14.5px]">
        <span className="flex min-w-0 items-center gap-2">
          <ArchetypeSwatch name={a.name} />
          <Link prefetch={false} className="link truncate" href={archetypePath(a.slug, query)}>
            vs {a.name}
          </Link>
        </span>
        <span className="num shrink-0 text-right text-[13.5px] text-ink-2" title={`${c.wins}–${c.losses}${c.draws ? `, ${c.draws} drawn` : ""}; 95% interval ${cellRange(c)}`}>
          <b className={beyond ? "text-ink" : "font-normal"}>{cellPct(c.p)}</b> <span className="text-muted">{cellRange(c)} · n={c.matches}</span>
        </span>
      </li>
    );
  };
  const list = (title: string, rows: Cell[], none: string) => (
    <div className="min-w-0">
      <h3 className="border-b border-rule pb-1 font-serif text-[17px] font-semibold">{title}</h3>
      {rows.length ? <ul>{rows.map(row)}</ul> : <p className="mt-2 text-[14px] text-muted">{none}</p>}
    </div>
  );
  const body = (
    <>
      <p className="mt-1 max-w-[75ch] text-[14px] text-ink-2">
        {name}&apos;s match win rate against the archetypes it met at paper events with round pairings in this range, with the 95% interval and the matches
        (n); only matchups with {MIN_CELL} or more matches. A rate in bold is above or below 50% beyond chance.
      </p>
      <div className="mt-3 grid gap-x-10 gap-y-5 md:grid-cols-2">
        {list("Best", best, "None above 50% with enough matches.")}
        {list("Worst", worst, "None below 50% with enough matches.")}
      </div>
      <p className="mt-3 text-[13px] text-muted">
        {data.mirror ? `${data.mirror.matches} mirror ${data.mirror.matches === 1 ? "match" : "matches"}. ` : ""}
        {data.thin ? `${data.thin} more ${data.thin === 1 ? "match" : "matches"} against archetypes met under ${MIN_CELL} times. ` : ""}
        <Link prefetch={false} className="link" href={query ? `/matchups?${query}` : "/matchups"}>
          Every matchup of the top archetypes <Arrow />
        </Link>{" "}
        · <TopDeckCredit inline />.
      </p>
    </>
  );
  if (bare) return <div className="pb-4 pt-1">{body}</div>;
  return (
    <Section id="matchups-h" title="Matchups" className="min-w-0">
      {body}
    </Section>
  );
}
