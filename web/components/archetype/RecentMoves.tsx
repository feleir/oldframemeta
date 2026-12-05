/**
 * "The last 4 weeks" on the archetype page: cards the archetype's lists picked up or dropped, main
 * deck and sideboard, against the 8 weeks before (lib/recent.ts), each with its share of lists
 * before → now. Says so when either side has too few lists. Server component.
 *
 *   <RecentMoves recent={data.recent} since={data.evoWeeks.at(-4)} format={data.format} query={data.query} />
 */
import { dateLabel } from "@/lib/dates";
import type { GameFormat } from "@/lib/formats";
import { pct } from "@/lib/format";
import { BEFORE_WEEKS, RECENT_MIN_LISTS, RECENT_MIN_POINTS, RECENT_WEEKS, type Recent, type RecentMove } from "@/lib/recent";
import CardLink from "@/components/CardLink";
import { Arrow } from "@/components/ui/Glyph";
import Section from "@/components/ui/Section";

export default function RecentMoves({
  recent,
  since,
  format,
  query,
  bare = false,
}: {
  recent: Recent;
  since: string;
  format: GameFormat;
  query: string;
  bare?: boolean;
}) {
  const list = (title: string, moves: RecentMove[]) => (
    <div>
      <h3 className="micro">{title}</h3>
      {moves.length === 0 ? (
        <p className="mt-1 text-[14px] text-muted">None beyond chance.</p>
      ) : (
        <ul className="mt-1 border-t border-line">
          {moves.map((m) => (
            <li key={`${m.board}:${m.key}`} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line py-1.5 text-[14px]">
              <span className="min-w-0">
                {m.oracle_id ? (
                  <CardLink name={m.name} format={format} query={query} />
                ) : (
                  m.name
                )}
                {m.board === "side" && <span className="meta text-[12px]"> · sideboard</span>}
              </span>
              <span className="num text-[13.5px] text-ink-2">
                {pct(m.before, 0)} <Arrow /> <b className="text-ink">{pct(m.now, 0)}</b>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  const meta = `since ${dateLabel(since)} · ${recent.nowLists} lists, against ${recent.beforeLists} in the ${BEFORE_WEEKS} weeks before`;
  const body = !recent.enough ? (
    <p className="text-[14px] text-muted">Too few lists to tell: each side needs {RECENT_MIN_LISTS}.</p>
  ) : (
    <>
      {bare && <p className="meta mb-2">{meta}</p>}
      <div className="grid gap-x-10 gap-y-5 md:grid-cols-2">
        {list("Picked up", recent.rising)}
        {list("Dropped", recent.falling)}
      </div>
      <p className="meta mt-2 text-[12px]">
        Share of the lists playing each card; moves of {RECENT_MIN_POINTS}+ points and beyond chance (two-proportion test, 95%). Basic lands left out.
      </p>
    </>
  );
  if (bare) return <div className="pb-4 pt-1">{body}</div>;
  return (
    <Section
      id="recent-h"
      title={<>The last {RECENT_WEEKS} weeks</>}
      aside={<p className="meta">{meta}</p>}
      className="min-w-0"
      headClassName="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
    >
      {body}
    </Section>
  );
}
