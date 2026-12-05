// The sections of a card's page below the hero: the play rate by month beside its price, where it is played
// (by archetype), the cards played beside it and the decks that placed with it.
import Link from "next/link";
import CardLink from "@/components/CardLink";
import PriceLineSvg from "@/components/charts/PriceLineSvg";
import ShareLineSvg from "@/components/charts/ShareLineSvg";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import { Approx, Arrow } from "@/components/ui/Glyph";
import PriceChange from "@/components/ui/PriceChange";
import Segmented from "@/components/ui/Segmented";
import Section from "@/components/ui/Section";
import TableScroll from "@/components/ui/TableScroll";
import type { CardData } from "@/app/cards/[slug]/_lib/load";
import { banMarks } from "@/lib/bans";
import { marketplace, productUrl } from "@/lib/currency";
import { dateLabel } from "@/lib/dates";
import { widenings } from "@/lib/evolution";
import { filtersQuery, monthLabel, type SearchParams } from "@/lib/filters";
import { printingNote } from "@/lib/formats";
import { pct } from "@/lib/format";
import { priceMove } from "@/lib/price-move";
import { money } from "@/lib/prices";
import { isLeague, placeShort } from "@/lib/finishes";
import { archetypePath, cardPath, deckPath } from "@/lib/routes";

/** Archetypes playing the card in the range: their share of the field, how many of their lists play it, where and how many. */
export function WhereItsPlayed({ data }: { data: CardData }) {
  const rows = data.uses;
  if (!rows.length) return null;
  const withCard = (slug: string) => `${archetypePath(slug, `${data.query}&card=${encodeURIComponent(data.card.oracle_id)}`)}#results`;
  return (
    <Section
      id="where-h"
      title={<>Where it&apos;s played</>}
      aside={
        <p className="meta">
          {rows.length} {rows.length === 1 ? "archetype" : "archetypes"} · {data.range.playing.toLocaleString("en")} lists
        </p>
      }
      className="scroll-mt-20"
      headClassName="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
    >
      <p className="mt-1 mb-3 max-w-[70ch] text-[14px] text-muted">
        Share of each archetype&apos;s card lists that play {data.card.name}, in the main deck and in the sideboard, and copies when played. The archetype
        opens on its decks with the card.
      </p>
      <TableScroll label={`Archetypes playing ${data.card.name}, scrolls sideways`}>
        <table className="data-table">
          <caption className="sr-only">Archetypes playing {data.card.name}</caption>
          <thead>
            <tr>
              <th scope="col" className="pr-2">
                Archetype
              </th>
              <th scope="col" className="hidden px-2 text-right sm:table-cell" title="The archetype's share of all decks in the range">
                Field
              </th>
              <th scope="col" className="px-2 text-right" title={`Share of the archetype's card lists playing ${data.card.name}`}>
                Plays it
              </th>
              <th scope="col" className="px-2 text-right">
                Main
              </th>
              <th scope="col" className="px-2 text-right">
                Side
              </th>
              <th scope="col" className="hidden pl-2 text-right sm:table-cell" title="Average copies when played: main deck / sideboard">
                Copies
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 25).map((u) => (
              <tr key={u.arch.slug}>
                <th scope="row" className="py-2 pr-2 text-left font-normal">
                  <span className="flex items-center gap-2">
                    <ArchetypeSwatch name={u.arch.name} />
                    <Link prefetch={false} href={withCard(u.arch.slug)} className="font-semibold text-ink hover:underline hover:underline-offset-[3px]">
                      {u.arch.name}
                    </Link>
                    <span className="num text-[13px] text-muted">{u.playing}</span>
                  </span>
                </th>
                <td className="num hidden px-2 py-2 text-right text-muted sm:table-cell">{pct(u.fieldShare)}</td>
                <td className="px-2 py-2 text-right">
                  <span className="flex items-center justify-end gap-2">
                    <span aria-hidden="true" className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-sunken md:inline-block">
                      <span className="block h-full bg-[var(--ink-2)]" style={{ width: `${Math.round((100 * u.playing) / Math.max(1, u.lists))}%` }} />
                    </span>
                    <span className="num font-semibold">{pct(u.lists ? u.playing / u.lists : null, 0)}</span>
                  </span>
                </td>
                <td className="num px-2 py-2 text-right">{u.main ? pct(u.main / u.lists, 0) : <span className="text-muted">–</span>}</td>
                <td className="num px-2 py-2 text-right">{u.side ? pct(u.side / u.lists, 0) : <span className="text-muted">–</span>}</td>
                <td className="num hidden py-2 pl-2 text-right text-ink-2 sm:table-cell">
                  {u.main ? `${(u.main_copies / u.main).toFixed(1)}` : "–"} / {u.side ? `${(u.side_copies / u.side).toFixed(1)}` : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {rows.length > 25 && <p className="meta mt-2">And {rows.length - 25} more archetypes with one or two lists.</p>}
      <p className="mt-2 text-[13px] text-muted">The number after each name is its lists with the card in the range.</p>
      <p className="mt-3">
        <Link
          prefetch={false}
          className="link text-[14px]"
          href={`/archetypes?${new URLSearchParams([...new URLSearchParams(data.query), ["card", data.card.name]])}`}
        >
          Archetypes that play {data.card.name} (add more cards)
          <Arrow />
        </Link>
        <span className="text-muted"> · </span>
        <Link
          prefetch={false}
          className="link text-[14px]"
          href={`/decks?${new URLSearchParams([...new URLSearchParams(data.query), ["card", data.card.name]])}`}
        >
          Deck search: every list with {data.card.name}
          <Arrow />
        </Link>
        <span className="text-muted"> · </span>
        <Link
          prefetch={false}
          className="link text-[14px]"
          href={`/build?${new URLSearchParams([...new URLSearchParams(data.query), ["card", data.card.name]])}`}
        >
          Start a deck with this card
          <Arrow />
        </Link>
      </p>
    </Section>
  );
}

/** Play rate by month (the range, widened to at least two years), with ban-list changes. */
export function PlayByMonth({ data }: { data: CardData }) {
  const marks = banMarks(data.plotMonths, data.bans);
  return (
    <Section id="play-h" title="Play rate by month" className="min-w-0">
      <p className="mt-1 mb-3 text-[14px] text-muted">
        Share of the month&apos;s card lists playing it (either board), {monthLabel(data.plotMonths[0])} – {monthLabel(data.f.to)}; the shaded band is the selected
        range{marks.length ? ", dashed lines are its ban-list changes" : ""}.
      </p>
      <ShareLineSvg months={data.plotMonths} values={data.monthly} name={`${data.card.name} play rate`} highlight={[data.f.from, data.f.to]} marks={marks} color="var(--arch-0)" />
      <details className="mt-2 text-[14px]">
        <summary className="inline-flex min-h-8 cursor-pointer items-center underline decoration-1 underline-offset-[3px]">View as table</summary>
        <table className="data-table mt-2 max-w-xs text-[14px]">
          <caption className="sr-only">{data.card.name} play rate by month</caption>
          <thead>
            <tr>
              <th scope="col" className="pr-4">
                Month
              </th>
              <th scope="col" className="text-right">
                Play rate
              </th>
            </tr>
          </thead>
          <tbody>
            {data.plotMonths.map((m, i) => (
              <tr key={m}>
                <th scope="row" className="py-1 pr-4 text-left font-normal">
                  {monthLabel(m)}
                </th>
                <td className="num py-1 text-right">{data.monthly[i] === null ? "–" : `${data.monthly[i]!.toFixed(1)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Section>
  );
}

/** The cheapest and the original printing, with links to the marketplace. `children`: the price history (when there is one). */
export function PricePanel({ data, children }: { data: CardData; children?: React.ReactNode }) {
  const { price, currency, card } = data;
  const rows = [
    { label: "Cheapest printing", value: price?.cheapest ?? null, set: price?.cheapest_set ?? null, id: price?.cheapest_product ?? null },
    { label: "Original printing", value: price?.original ?? null, set: price?.original_set ?? null, id: price?.original_product ?? null },
  ];
  return (
    <Section id="price-h" title="Price" className="min-w-0 scroll-mt-20">
      <p className="mt-1 mb-3 text-[14px] text-muted">
        {marketplace(currency)}
        {price?.date ? `, ${dateLabel(price.date)}` : ""}. Deck prices on this site use the cheapest {printingNote(data.format, data.ce)}.
      </p>
      <dl className="border-t border-line">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-4 border-b border-line py-2.5">
            <dt className="min-w-0">
              <span className="block text-[14px] text-ink-2">{r.label}</span>
              <span className="block truncate text-[13px] text-muted">{r.set ?? "–"}</span>
            </dt>
            <dd className="num text-right font-serif text-[22px] font-semibold">
              {r.value === null ? (
                <span className="text-muted">–</span>
              ) : (
                <a className="inline-flex min-h-6 items-center hover:underline" href={productUrl(currency, r.id, card.name)} target="_blank" rel="noopener noreferrer">
                  {money(r.value, currency)}
                  <Arrow dir="out" className="ml-1 text-[14px] opacity-60" />
                  <span className="sr-only"> (opens {marketplace(currency)})</span>
                </a>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {children}
    </Section>
  );
}

// Under this many price points the chart shows no % change: two or three early points (a new card, a fresh
// USD series) made a jump from one day's quote read like a trend.
const MIN_CHANGE_POINTS = 4;

/** The cheapest printing's price over time, with the change since the first point; a note until there are two. */
export function PriceHistory({ data }: { data: CardData }) {
  const pts = data.history;
  const m = (x: number) => money(x, data.currency);
  if (pts.length < 2)
    return (
      <p className="mt-3 text-[13px] text-muted">
        {pts.length ? `Price history starts ${dateLabel(pts[0].date)}` : "No price history yet"}: the chart fills in as {data.currency === "eur" ? "daily" : "weekly"} prices come in.
      </p>
    );
  const first = pts[0];
  const last = pts[pts.length - 1];
  const change = priceMove(last.price, first.price) ?? 0;
  return (
    <figure className="mt-4">
      <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 text-[13.5px]">
        <span className="text-ink-2">Cheapest printing since {dateLabel(first.date)}</span>
        <span className="num">
          <span className="text-muted">
            {m(first.price)} <Arrow /> {m(last.price)}
          </span>
          {pts.length >= MIN_CHANGE_POINTS && (
            <>
              {" "}
              <PriceChange change={change} />
            </>
          )}
        </span>
      </figcaption>
      <PriceLineSvg points={pts} label={`${data.card.name}, cheapest printing`} money={m} />
      <p className="mt-1 text-[12.5px] text-muted">
        {data.currency === "eur" ? "Cardmarket trend of today's cheapest printing; daily for six weeks, weekly before." : "TCGplayer market price of today's cheapest printing, weekly."}
      </p>
    </figure>
  );
}

// "Played alongside" needs this many lists main-decking the card to show its shares as they are;
// from PLAYED_WITH_MIN_SHOWN up to it they show as anecdotal, below that not at all (1 of 2 is no 50%).
const PLAYED_WITH_SOLID = 10;
const PLAYED_WITH_MIN_SHOWN = 3;

/**
 * Cards most over-represented in the lists that main-deck this one. Few lists (under
 * PLAYED_WITH_SOLID) are labelled anecdotal, with links that widen the filters (lib/evolution.ts
 * widenings); very few hide the cards behind a one-line explanation.
 */
export function PlayedWith({ data }: { data: CardData }) {
  const n = data.co[0]?.card_lists ?? data.range.main;
  if (n === 0) return null;
  const thin = n < PLAYED_WITH_SOLID;
  const hidden = n < PLAYED_WITH_MIN_SHOWN || data.co.length === 0;
  const widen = thin
    ? widenings(data.f, data.allMonths.first).map((w) => ({ label: w.label, href: `${cardPath(data.card.name, data.format, filtersQuery(w.filters))}#with-h` }))
    : [];
  const widenLinks = widen.length > 0 && (
    <>
      {" "}
      More lists:{" "}
      {widen.map((w, i) => (
        <span key={w.label}>
          {i > 0 ? " · " : ""}
          <Link prefetch={false} href={w.href} className="link">
            {w.label}
          </Link>
        </span>
      ))}
      .
    </>
  );
  const lists = `${n} ${n === 1 ? "list" : "lists"}`;
  return (
    <Section id="with-h" title="Played alongside" className="scroll-mt-20">
      {hidden ? (
        <p className="mt-1 max-w-[70ch] text-[14px] text-ink-2">
          Only {lists} with {data.card.name} main deck under these filters: too few to say what goes with it.{widenLinks}
        </p>
      ) : (
        <PlayedWithList data={data} note={thin ? <>From {lists}: anecdotal, one list moves a share by {Math.round(100 / n)} points.{widenLinks}</> : null} />
      )}
    </Section>
  );
}

function PlayedWithList({ data, note }: { data: CardData; note: React.ReactNode }) {
  return (
    <>
      <p className="mt-1 mb-3 max-w-[70ch] text-[14px] text-muted">
        Main-deck cards in the most lists with {data.card.name} main deck, compared with the whole field: the cards that go with it.
      </p>
      {note && <p className="mb-3 max-w-[70ch] border-l-2 border-line-strong pl-3 text-[14px] text-ink-2">{note}</p>}
      <ul className="grid gap-x-8 sm:grid-cols-2">
        {data.co.map((c) => {
          const w = c.card_lists ? c.with_n / c.card_lists : 0;
          const fld = c.lists ? c.field_n / c.lists : 0;
          return (
            <li key={c.oracle_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b border-line py-2">
              <CardLink name={c.name} format={data.format} image={c.image_normal} className="truncate font-semibold" />
              <span className="num text-right text-[14px]">
                <b>{pct(w, 0)}</b> <span className="text-muted">vs {pct(fld, 0)}</span>
              </span>
              <span aria-hidden="true" className="col-span-2 mt-1 block h-1 overflow-hidden rounded-full bg-sunken">
                <span className="relative block h-full">
                  <span className="absolute inset-y-0 left-0 bg-[var(--faint)]" style={{ width: `${Math.round(100 * fld)}%` }} />
                  <span className="absolute inset-y-0 left-0 bg-[var(--ink-2)] opacity-75" style={{ width: `${Math.round(100 * w)}%` }} />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[13px] text-muted">
        First number: share of the lists with {data.card.name} main deck; second: share of all lists in the range. Basic lands left out.
      </p>
      <PlayedWithHere data={data} />
    </>
  );
}

/** Lists needed with the card, and without it in the same archetypes, before a comparison says anything. */
const HERE_MIN_LISTS = 10;

/**
 * What goes with the card beyond its archetypes: in its lists against the lists of the same
 * archetypes without it (lib/queries.ts coPlayedInArchetypes). Most cards live in one archetype, so
 * "Played alongside" mostly lists that archetype's staples; this shows the package the card brings.
 */
function PlayedWithHere({ data }: { data: CardData }) {
  const rows = data.coHere.filter((c) => c.with_n > c.expected);
  const first = data.coHere[0];
  if (!first || first.card_lists < HERE_MIN_LISTS || first.base_lists < HERE_MIN_LISTS) return null;
  return (
    <div className="mt-6">
      <h3 className="font-serif text-[19px] font-semibold">Beyond its archetype</h3>
      <p className="mt-1 mb-2 max-w-[70ch] text-[14px] text-muted">
        Played more often with {data.card.name} than in the same archetypes&apos; {first.base_lists} lists without it ({first.card_lists} lists with it): what
        the card brings along.
      </p>
      {rows.length === 0 ? (
        <p className="text-[14px] text-muted">Nothing: its lists play what the rest of their archetype plays.</p>
      ) : (
        <ul className="grid gap-x-8 sm:grid-cols-2">
          {rows.map((c) => (
            <li key={c.oracle_id} className="flex items-baseline justify-between gap-3 border-b border-line py-2">
              <CardLink name={c.name} format={data.format} image={c.image_normal} className="truncate font-semibold" />
              <span className="num shrink-0 text-right text-[14px]">
                <b>{pct(c.with_n / c.card_lists, 0)}</b> <span className="text-muted">vs {pct(c.expected / c.card_lists, 0)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PAGE = 10;

/** Decks that played the card in the range, newest first: top 8 by default, every placing with `place=any`. */
export function CardResults({ data, sp, path }: { data: CardData; sp: SearchParams; path: string }) {
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const any = one("place") === "any";
  const rows = any ? data.finishes : data.finishes.filter((d) => d.rank_high !== null && d.rank_high <= 8);
  const wins = data.finishes.filter((d) => d.rank_high === 1).length;
  const page = Math.max(1, Math.min(Number(one("page")) || 1, Math.ceil(rows.length / PAGE) || 1));
  const shown = rows.slice(0, page * PAGE);
  const href = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams(data.query);
    if (any) p.set("place", "any");
    for (const [k, v] of Object.entries(extra)) if (v === undefined) p.delete(k);
    else p.set(k, v);
    return `${path}?${p}#results`;
  };
  if (!data.finishes.length) return null;
  return (
    <Section
      id="results-h"
      sectionId="results"
      title={
        <>
          Results with it <span className="num text-muted">{rows.length}</span>
        </>
      }
      aside={
        <Segmented
          label="Placings"
          size="sm"
          options={[
            { label: "Top 8", href: href({ place: undefined, page: undefined }), active: !any },
            { label: "All placings", href: href({ place: "any", page: undefined }), active: any },
          ]}
        />
      }
      headClassName="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2"
      className="scroll-mt-20"
    >
      <p className="mt-1 text-[14px] text-muted">
        Decks whose card list plays {data.card.name}, newest first · {wins} {wins === 1 ? "win" : "wins"} in the range. A deck opens with its list on this site.
      </p>
      {rows.length === 0 ? (
        <p className="py-4 text-[14px] text-muted">No top-8 deck played it in this range.</p>
      ) : (
        <ul className="mt-2 border-t border-line">
          {shown.map((d) => (
            <li key={d.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 border-b border-line py-2.5">
              <span className="min-w-0">
                <span className="font-mono text-[12.5px] font-medium tracking-[0.04em] text-ink-2 uppercase">{placeShort(d.rank_text, d.event)}</span>
                {d.players && !isLeague(d.event) ? <span className="font-mono text-[12.5px] font-medium tracking-[0.04em] text-muted uppercase"> of {d.players}</span> : null}
                {" · "}
                <Link prefetch={false} href={deckPath(d.deck_id, data.format)} className="link font-semibold">
                  {d.archetype ?? "Unclassified"}
                </Link>
                <span className="text-ink-2"> · {d.player || "Unknown player"}</span>
              </span>
              <span className="num text-right font-semibold">
                {d.cheapest !== null ? (
                  <>
                    {d.missing ? <Approx label="about " /> : null}
                    {money(d.cheapest, data.currency)}
                  </>
                ) : (
                  <span className="font-normal text-muted">–</span>
                )}
              </span>
              <span className="col-span-2 truncate text-[13.5px] text-muted" title={d.event ?? ""}>
                <span className="num text-ink-2">
                  {d.main ? `${d.main}× main` : ""}
                  {d.main && d.side ? ", " : ""}
                  {d.side ? `${d.side}× side` : ""}
                </span>{" "}
                · {d.event} · {dateLabel(d.date)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > shown.length && (
        <nav aria-label="More results" className="mt-3 flex flex-wrap items-center gap-3">
          <span className="meta">
            Showing {shown.length} of {rows.length}
          </span>
          <Link prefetch={false} scroll={false} className="btn btn-sm" href={href({ page: String(page + 1) })}>
            Show {Math.min(PAGE, rows.length - shown.length)} more
          </Link>
        </nav>
      )}
      <p className="mt-3 text-[13px] text-muted">
        Price: the list (main + sideboard) at each card&apos;s cheapest {marketplace(data.currency)} {printingNote(data.format, data.ce)}; <Approx /> when a card
        has no price.
      </p>
    </Section>
  );
}
