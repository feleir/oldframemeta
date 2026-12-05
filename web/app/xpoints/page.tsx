// /xpoints (Old School only): the X-point list and where decks spend their 10 points: points spent
// per card and the most played cards by month, from the deck lists, with decks over the budget as a
// data check. Events whose decks have no lists fall back to tcdecks' card totals for the date, and
// say so.
import CardLink from "@/components/CardLink";
import { cardSrcSet } from "@/lib/card-image";
import { Caret } from "@/components/ui/Glyph";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isBasicName, type Board } from "@/lib/cards";
import { availableFormats } from "@/lib/db";
import { dayLabel } from "@/lib/dates";
import { pct, plural } from "@/lib/format";
import DeckLink from "@/components/DeckLink";
import Segmented from "@/components/ui/Segmented";
import PageHeader from "@/components/ui/PageHeader";
import TableScroll from "@/components/ui/TableScroll";
import Section from "@/components/ui/Section";
import { profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import {
  pointsArchetypes,
  pointsByMonth,
  pointsEvents,
  pointsList,
  pointSpend,
  POINT_BUDGET,
  pointsSince,
  cardArt,
  xpointCardsByMonth,
  xpointLists,
  xpointListSpend,
  type MonthCard,
  type OsCard,
  type MonthPoints,
  type PointsEvent,
} from "@/lib/oldschool";
import { placeShort } from "@/lib/finishes";
import { eventPath, inFormat } from "@/lib/routes";
import { deckPoints, type DeckPoints } from "@/lib/xpoints";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Old School X-points: where the points go",
  description:
    "X-point Old School Magic: The Gathering: the current points list and how decks spend their 10 points, card by card, from tcdecks.net deck lists.",
};

const TOP_CARDS = 30;

export default async function PointsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const board = sp.board === "side" ? "side" : "main";
  // Old School only: opened in another format (a bare /xpoints link with a Premodern cookie), redirect
  // to the same URL with ?format=oldschool so proxy.ts serves it in Old School (307: the URL itself is fine).
  if (!profile(await currentFormat()).xpoints) {
    // No Old School data in the database: the format would fall back to Premodern and loop.
    if (!(await availableFormats()).includes("oldschool")) notFound();
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v ? [v] : []) if (k !== "format") q.append(k, x);
    q.set("format", "oldschool");
    redirect(`/xpoints?${q}`);
  }
  const [since, spend, months, events, archs, list, cardMonths, lists, listSpend] = await Promise.all([
    pointsSince(),
    pointSpend(),
    pointsByMonth(),
    pointsEvents(),
    pointsArchetypes(),
    pointsList(),
    xpointCardsByMonth(board),
    xpointLists(),
    xpointListSpend(),
  ]);
  // No first day of the list in the data (lib/oldschool.ts pointsSince logs it): no figures to show yet, not an error.
  if (since === null) {
    return (
      <div>
        <PageHeader kicker="X-points · Old School" title="X-points: where the points go" kickerClassName="pt-4">
          X-point decks get {POINT_BUDGET} points to spend on cards, on top of Atlantic rules.
        </PageHeader>
        <p className="panel mt-8 p-4 text-ink-2">The X-point figures are being loaded. Check back after the next data update.</p>
      </div>
    );
  }
  const points = new Map(list.map((p) => [p.card, p.points]));
  const decksPts = deckPoints(lists, listSpend, points);
  const over = decksPts.filter((d) => d.points > POINT_BUDGET);

  const spent = spend.rows.reduce((s, r) => s + r.spent, 0);
  const top = spend.rows[0]?.spent || 1;
  const art = await cardArt([...new Set([...list.map((p) => p.card), ...cardMonths.map((r) => r.card)])]);
  const byPoints = new Map<number, string[]>();
  for (const r of list) byPoints.set(r.points, [...(byPoints.get(r.points) ?? []), r.card]);
  const levels = [...byPoints.keys()].sort((a, b) => b - a);
  const decks = archs.reduce((s, a) => s + a.decks, 0);
  const totalsEvents = spend.events - spend.listEvents;
  const source =
    spend.listEvents && totalsEvents
      ? `deck lists for ${plural(spend.listEvents, "event")}, card totals for ${totalsEvents}`
      : spend.listEvents
        ? "deck lists"
        : "card totals";

  return (
    <div>
      <PageHeader kicker="X-points · Old School" title="X-points: where the points go" kickerClassName="pt-4">
        X-point decks get {POINT_BUDGET} points to spend on the cards below (each copy counts, main deck and sideboard), on top of Atlantic rules.
        Under the current list, since {dayLabel(since, true)}: <b className="num text-ink">{events.length}</b> X-point events,{" "}
        <b className="num text-ink">{decks}</b> listed decks, <b className="num text-ink">{decksPts.length}</b> with a card list.
      </PageHeader>

      <details className="panel group mt-8">
        <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-2 py-3 [&::-webkit-details-marker]:hidden">
          <h2 className="text-[24px] leading-[1.2]">The points list</h2>
          <span className="text-[14px] text-ink underline decoration-1 underline-offset-[3px]">
            {list.length} cards, 1 to {levels[0] ?? 0} points <span className="group-open:hidden">
              · show <Caret />
            </span>
            <span className="hidden group-open:inline">
              · hide <Caret up />
            </span>
          </span>
        </summary>
        <div className="pb-4">
          <div className="space-y-3">
            {levels.map((p) => (
              <div key={p} className="flex flex-col gap-1.5 sm:flex-row sm:gap-4">
                <h3 className="num w-20 shrink-0 pt-1 text-sm font-semibold whitespace-nowrap">
                  {p} point{p === 1 ? "" : "s"}
                </h3>
                <ul className="flex flex-wrap gap-2">
                  {byPoints.get(p)!.map((c) => (
                    <li key={c} className="w-[68px] sm:w-[76px]">
                      <CardLink name={c} format="oldschool" image={art.get(c)?.image_normal ?? null} tone="block" title={c}>
                        {art.get(c)?.image_small ? (
                          <img
                            {...cardSrcSet(art.get(c)!.image_small)}
                            sizes="(min-width: 640px) 76px, 68px"
                            alt={c}
                            width={146}
                            height={204}
                            loading="lazy"
                            className="h-auto w-full rounded-[4.75%/3.5%]"
                          />
                        ) : (
                          <span className="block aspect-[146/204] rounded-[4px] bg-sunken p-1 text-[12px]">{c}</span>
                        )}
                      </CardLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </details>

      {spend.decks === 0 && decksPts.length === 0 ? (
        <p className="panel mt-4 p-4 text-ink-2">No X-point card lists or card totals yet for {new Date(since).getUTCFullYear()}.</p>
      ) : (
        <>
          <Section
            id="spend-h"
            title="Points spent per card"
            note={<>Across {plural(spend.events, "X-point event")} ({spend.decks} decks; from {source}): copies × points, and the share of all points spent.</>}
            className="mt-8 min-w-0"
          >
            <TableScroll label="Points spent per card, scrolls sideways" className="mt-3">
              <table className="data-table text-[14px]">
                <thead>
                  <tr>
                    <th scope="col" className="pr-2">
                      Card
                    </th>
                    <th scope="col" className="px-2 text-right">
                      Pts
                    </th>
                    <th scope="col" className="hidden px-2 text-right sm:table-cell">
                      Copies
                    </th>
                    <th scope="col" className="px-2 text-right" title="Copies per deck">
                      Per deck
                    </th>
                    <th scope="col" className="pl-2">
                      Share of points
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {spend.rows.map((r) => (
                    <tr key={r.card} className={r.spent ? "" : "text-muted"}>
                      <th scope="row" className="py-1.5 pr-2 text-left font-medium">
                        <CardName name={r.card} card={art.get(r.card)} />
                      </th>
                      <td className="num px-2 py-1.5 text-right">{r.points}</td>
                      <td className="num hidden px-2 py-1.5 text-right sm:table-cell" title={`${r.main} main, ${r.side} sideboard`}>
                        {r.main + r.side}
                        {r.side ? <span className="text-[12.5px] text-muted"> ({r.side} sb)</span> : null}
                      </td>
                      <td className="num px-2 py-1.5 text-right">{spend.decks ? ((r.main + r.side) / spend.decks).toFixed(2) : "–"}</td>
                      <td className="py-1.5 pl-2">
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 bg-ink-2" style={{ width: `${Math.max(2, (60 * r.spent) / top)}px` }} aria-hidden="true" />
                          <span className="num">{pct(spent ? r.spent / spent : 0)}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </Section>

          <CardsByMonth rows={cardMonths} months={months} points={points} board={board} art={art} />

          {decksPts.length > 0 && <OverBudget decks={over} />}

          <EventList events={events} />
        </>
      )}
      <p className="mt-6 text-[13px] text-muted">
        Points use the current X-point list (xpointoldschool.com) and only X-point events since {dayLabel(since, true)}; earlier events used
        other lists. A deck&apos;s points come from its card list on tcdecks.net. Events without lists use tcdecks&apos; most played cards for the
        event&apos;s date instead (events sharing a date with another Old School event have none).
      </p>
    </div>
  );
}

function OverBudget({ decks }: { decks: DeckPoints[] }) {
  return (
    <details id="over-h" className="arch-fold mt-10 scroll-mt-20">
      <summary className="text-[15px] font-semibold text-ink-2">
        <span>
          Data check: over {POINT_BUDGET} points{" "}
          <span className="meta font-normal">({decks.length === 0 ? "none" : plural(decks.length, "list")})</span>
        </span>
      </summary>
      <div className="pb-4">
        <p className="mt-1 max-w-[70ch] text-[14px] text-muted">
          Card lists that add up to more than {POINT_BUDGET} points under the current list. Usually the event used its own points or an older list, or
          tcdecks has the list wrong. They stay in the figures above.
        </p>
        {decks.length === 0 ? (
          <p className="mt-2 text-[14px] text-ink-2">None: every X-point list is within the budget.</p>
        ) : (
          <ul className="mt-2 border-t border-line">
            {decks.map((d) => (
              <li key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-line py-2.5">
                <span className="min-w-0">
                  <span className="font-mono text-[12.5px] font-medium tracking-[0.04em] text-ink-2 uppercase">{placeShort(d.rank_text, d.event)}</span> ·{" "}
                  <DeckLink id={d.id} format="oldschool" url={d.url} source="tcdecks" className="link font-semibold">
                    {d.player || "Unknown player"}
                  </DeckLink>{" "}
                  <span className="text-ink-2">· {d.archetype ?? "Unclassified"}</span>
                </span>
                <span className="num text-right font-semibold">{d.points} pts</span>
                <span className="col-span-2 text-[13.5px] text-muted">
                  {d.event} · {dayLabel(d.date, true)} · {d.cards.map((c) => `${c.copies} ${c.card} (${c.points})`).join(", ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

/** Every X-point event with its points per deck, and where those come from. */
function EventList({ events }: { events: PointsEvent[] }) {
  return (
    <Section id="events-h" title="Events" className="mt-10">
      <p className="mt-1 text-[14px] text-muted">Points spent per deck at each event: from the card lists, or from the card totals where there are no lists.</p>
      <ul className="mt-2">
        {events.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-3 border-b border-line py-2.5">
            <span className="min-w-0">
              <Link prefetch={false} className="link line-clamp-1 font-semibold" href={eventPath(e.id, "oldschool")}>
                {e.name}
              </Link>
              <span className="text-[13.5px] text-muted">
                {dayLabel(e.date, true)}
                {e.players ? ` · ${e.players} players` : ""} · {e.decks} decks{e.winner ? ` · won by ${e.winner}` : ""}
              </span>
            </span>
            <span className="text-right whitespace-nowrap">
              {e.source && e.counted ? (
                <>
                  <span className="num">
                    <b>{((e.points ?? 0) / e.counted).toFixed(1)}</b> <span className="text-[13px] text-muted">pts/deck</span>
                  </span>
                  <span className="block text-[12.5px] text-muted">
                    {e.source === "lists" ? (e.lists === e.decks ? "card lists" : `${e.lists} of ${e.decks} lists`) : "card totals"}
                  </span>
                </>
              ) : (
                <span className="text-[13px] text-muted">no card numbers</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The most played cards in X-point decks: copies per deck overall and month by month. */
function CardsByMonth({
  rows,
  months,
  points,
  board,
  art,
}: {
  rows: MonthCard[];
  months: MonthPoints[];
  points: Map<string, number>;
  board: Board;
  art: Map<string, OsCard>;
}) {
  const decks = new Map(months.map((m) => [m.month, m.decks]));
  const total = months.reduce((s, m) => s + m.decks, 0);
  const by = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (isBasicName(r.card)) continue;
    const m = by.get(r.card) ?? new Map<string, number>();
    m.set(r.month, r.copies);
    by.set(r.card, m);
  }
  const cards = [...by]
    .map(([card, m]) => ({ card, m, all: [...m.values()].reduce((s, n) => s + n, 0) }))
    .sort((a, b) => b.all - a.all || a.card.localeCompare(b.card))
    .slice(0, TOP_CARDS);
  const max = Math.max(1, ...cards.flatMap((c) => months.map((mo) => (mo.decks ? (c.m.get(mo.month) ?? 0) / mo.decks : 0))));
  const short = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en", { month: "short", timeZone: "UTC" });
  return (
    <Section
      id="cards-h"
      title="Most played cards"
      note={<>Copies per deck in X-point events with card numbers ({total} decks), overall and by month; darker = more. Basic lands left out.</>}
      aside={
        <Segmented
          label="Board"
          options={[
            { label: "Main", href: inFormat("/xpoints#cards-h", "oldschool"), active: board === "main" },
            { label: "Sideboard", href: inFormat("/xpoints?board=side#cards-h", "oldschool"), active: board === "side" },
          ]}
        />
      }
      className="mt-10 min-w-0"
      noteClassName="mt-1"
    >
      <TableScroll label="Most played cards by month, scrolls sideways" className="mt-3">
        <table className="data-table text-[14px]">
          <caption className="sr-only">Copies per deck by month, {board === "side" ? "sideboard" : "main deck"}</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-[1] bg-bg pr-3">
                Card
              </th>
              <th scope="col" className="px-2 text-right">
                All
              </th>
              {months.map((m) => (
                <th key={m.month} scope="col" className="px-1.5 text-center" title={`${m.decks} decks`}>
                  {short(m.month)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cards.map((c) => (
              <tr key={c.card}>
                <th scope="row" className="sticky left-0 z-[1] max-w-[12rem] truncate bg-bg py-1.5 pr-3 text-left font-medium">
                  <CardName name={c.card} card={art.get(c.card)} />
                  {points.has(c.card) && (
                    <span className="ml-1.5 rounded bg-ink px-1 text-[12px] font-semibold text-bg" title={`${points.get(c.card)} points`}>
                      {points.get(c.card)}
                    </span>
                  )}
                </th>
                <td className="num px-2 py-1.5 text-right font-semibold">{total ? (c.all / total).toFixed(2) : "–"}</td>
                {months.map((m) => {
                  const v = decks.get(m.month) ? (c.m.get(m.month) ?? 0) / decks.get(m.month)! : 0;
                  return (
                    <td
                      key={m.month}
                      className="num px-1.5 py-1.5 text-center"
                      style={v ? { background: `color-mix(in srgb, var(--ink-2) ${Math.round((35 * v) / max)}%, transparent)` } : undefined}
                    >
                      {v ? v.toFixed(1) : <span className="text-muted">·</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <p className="mt-2 text-[13px] text-muted">The dark tag is the card&apos;s cost in points.</p>
    </Section>
  );
}

/** A card name with a small art thumbnail; the full card on hover (or tap). */
function CardName({ name, card }: { name: string; card: OsCard | undefined }) {
  return (
    <CardLink name={name} format="oldschool" image={card?.image_normal ?? null} tone="link" className="inline-flex items-center gap-2 align-middle">
      {card?.art_crop ? (
        <img src={card.art_crop} alt="" width={30} height={22} loading="lazy" className="h-[22px] w-[30px] shrink-0 rounded-sm object-cover" />
      ) : (
        <span className="h-[22px] w-[30px] shrink-0 rounded-sm bg-sunken" aria-hidden="true" />
      )}
      <span className="truncate">{name}</span>
    </CardLink>
  );
}
