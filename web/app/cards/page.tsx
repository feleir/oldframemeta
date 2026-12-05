import type { Metadata } from "next";
import Link from "next/link";
import FoldHashOpener from "@/components/archetype/FoldHashOpener";
import CardLink from "@/components/CardLink";
import CardCombobox from "@/components/CardCombobox";
import FilterBar from "@/components/FilterBar";
import ChangeChip, { ChangeKey } from "@/components/ui/ChangeChip";
import ManaCost from "@/components/ui/ManaCost";
import PriceChange from "@/components/ui/PriceChange";
import Segmented from "@/components/ui/Segmented";
import RowList from "@/components/ui/RowList";
import PageHeader from "@/components/ui/PageHeader";
import TableScroll from "@/components/ui/TableScroll";
import Section from "@/components/ui/Section";
import { marketplace, productUrl } from "@/lib/currency";
import { dateLabel, monthRangeLabel } from "@/lib/dates";
import { filtersQuery, type SearchParams } from "@/lib/filters";
import { formatLabel, printingNote, profile } from "@/lib/formats";
import { pct } from "@/lib/format";
import { comparisonRange } from "@/lib/meta-overview";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { money } from "@/lib/prices";
import { cardTrends, cheapestPrices, fieldCardRates, playedCardNames, rareTopCards, type RareTop } from "@/lib/queries";
import { breakouts, cardMovers, cardRateRows, PRICE_MOVE_CARDS, priceMoves, unusualWinners, type CardRow } from "@/lib/card-discovery";
import { placeOf } from "@/lib/finishes";
import { archetypePath, cardHitPath, cardPath, deckPath, formatQuery, withQuery } from "@/lib/routes";
import { playLabel } from "@/lib/search";
import { siteSearch } from "@/lib/site-search";
import { BREAKOUT_FACTOR, BREAKOUT_MAX_BEFORE } from "@/lib/thresholds";
import { Arrow } from "@/components/ui/Glyph";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} cards`,
    description: `Search every Premodern and Old School Magic: The Gathering card: where it is played, copies, price and the decks that placed with it. The most played ${game} cards, rising and falling, and prices to watch.`,
  };
}

const TYPES = {
  all: { label: "All", test: () => true },
  creature: { label: "Creatures", test: (t: string) => /Creature/.test(t) },
  spell: { label: "Other spells", test: (t: string) => !/Creature|Land/.test(t) },
  land: { label: "Lands", test: (t: string) => /Land/.test(t) && !/Creature/.test(t) },
} as const;
type TypeKey = keyof typeof TYPES;
const SHOW = 40;
type Row = CardRow;

export default async function CardsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const { f, first, allMonths, format, currency, ce } = await pageFilters(sp);
  const q = one("q").trim().slice(0, 80);
  const typeParam = one("type");
  const type: TypeKey = typeParam in TYPES ? (typeParam as TypeKey) : "all";
  const showAll = one("all") === "1";
  const game = formatLabel(format);
  const query = filtersQuery(f);
  const keep: Record<string, string> = {};
  if (type !== "all") keep.type = type;
  const self = (extra: Record<string, string | null>) => withQuery(`/cards?${filtersQuery(f, keep)}`, extra);

  const prev = comparisonRange(f.from, f.to, first);
  const [found, now, before, rare, played] = await Promise.all([
    q ? siteSearch(q, format, { cards: 30, archetypes: 8 }) : null,
    fieldCardRates(f, f.from, f.to),
    prev ? fieldCardRates(f, prev[0], prev[1]) : null,
    rareTopCards(f),
    playedCardNames(f, f.from, f.to), // the deck search box's suggestions
  ]);
  const unusual = unusualWinners(rare);
  const rows = cardRateRows(now, before);
  const typed = rows.filter((r) => TYPES[type].test(r.type_line ?? ""));
  const shown = showAll ? typed : typed.slice(0, SHOW);
  const { rising, falling } = cardMovers(rows, before);
  const breaking = breakouts(rows);

  // Prices: the shown cards' cheapest printings, and price moves among the most played cards.
  const top = rows.slice(0, PRICE_MOVE_CARDS).map((r) => r.oracle_id);
  const ids = [...new Set([...shown.map((r) => r.oracle_id), ...top])];
  const [prices, trends] = await Promise.all([cheapestPrices(ids, currency), cardTrends(top, currency)]);
  const moves = priceMoves(rows, trends.trends);

  const breakoutSummary = breaking.length
    ? `${breaking.length} ${breaking.length === 1 ? "card" : "cards"} · ${breaking
        .slice(0, 2)
        .map((r) => r.name)
        .join(", ")}`
    : "none in this range";
  const unusualSummary = unusual.length
    ? `${unusual.length} ${unusual.length === 1 ? "card" : "cards"} · ${unusual
        .slice(0, 2)
        .map((r) => r.name)
        .join(", ")}`
    : "none in this range";
  const priceMovesSummary = moves.length
    ? `${moves.length} ${moves.length === 1 ? "card" : "cards"} · ${moves
        .slice(0, 2)
        .map((m) => m.r.name)
        .join(", ")}`
    : "none moved 10%+";

  return (
    <div>
      <FoldHashOpener />
      <FilterBar path="/cards" filters={f} months={allMonths} keep={keep} />
      <PageHeader kicker={<>Cards · {game}</>} title="Cards">
        Every card has a page: where it is played, in which archetypes and how many copies, what it costs and the decks that placed with it. The search
        in the header finds any card or archetype, in Premodern and Old School.
      </PageHeader>

      {/* Decklist search (/decks): clearly distinguished from card-page lookup in the site header. */}
      <form method="get" action="/decks" role="search" aria-labelledby="find-lists-h" className="mt-5 flex max-w-xl flex-wrap items-center gap-x-2 gap-y-1.5">
        {[...new URLSearchParams(query)].map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <span id="find-lists-h" className="w-full text-[14px] font-semibold text-ink">
          Search decklists by card{" "}
          <span className="font-normal text-muted">
            · opens the deck search for lists in {monthRangeLabel(f.from, f.to)} playing this card (use Search in the header to look up a card page)
          </span>
        </span>
        <CardCombobox
          name="card"
          names={played}
          id="find-lists-card"
          label="Card the decklists play"
          placeholder={`e.g. ${profile(format).exampleCard}`}
          className="min-h-11 w-64 max-w-[62vw] rounded-[4px] border border-control bg-surface px-3 text-[16px] text-ink placeholder:text-muted"
        />
        <button type="submit" className="btn min-h-11 px-4">
          Find decklists
        </button>
      </form>
      <p className="mt-4 text-[14px] lg:hidden">
        <a href="#movers-h" className="link">
          Movers, breakouts &amp; price moves <Arrow dir="down" />
        </a>
      </p>

      {found && (
        <Section id="found-h" title={<>Results for &ldquo;{q}&rdquo;</>} size="none" className="mt-6" titleClassName="text-[22px] leading-[1.2]">
          {found.cards.length === 0 && found.archetypes.length === 0 ? (
            <p className="mt-2 text-[14px] text-muted">No card or archetype by that name in Premodern or Old School.</p>
          ) : (
            <div className="mt-3 grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <ul className="border-t border-line">
                {found.cards.map((c) => (
                  <li key={c.oracle_id} className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-3 border-b border-line py-2">
                    {c.image_small ? (
                      <img src={c.image_small} alt="" width={40} height={56} loading="lazy" className="h-[56px] w-[40px] rounded-[2px] bg-sunken" />
                    ) : (
                      <span className="h-[56px] w-[40px] rounded-[2px] bg-sunken" />
                    )}
                    <span className="min-w-0">
                      <Link prefetch={false} href={cardHitPath(c, format)} className="flex items-center gap-2 font-semibold text-ink hover:underline">
                        <span className="truncate">{c.name}</span>
                        <ManaCost cost={c.mana_cost} size={14} />
                      </Link>
                      <span className="mt-0.5 flex flex-wrap gap-x-4 text-[13px] text-muted">
                        {c.formats.map((u) => (
                          <CardLink key={u.format} name={c.name} format={u.format} tone="inherit" className={u.legality === "banned" ? "text-[var(--ban)]" : ""}>
                            <span className="font-mono text-label tracking-[0.04em] uppercase">{formatLabel(u.format)}</span> {playLabel(u)}
                          </CardLink>
                        ))}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              {found.archetypes.length > 0 && (
                // An archetype named by the query (lib/search.ts archetypesFirst) comes before the cards on phones; from
                // 1024 px the archetypes are the right-hand column anyway.
                <div className={found.archetypesFirst ? "max-lg:order-first" : undefined}>
                  <h3 className="micro mb-1">Archetypes</h3>
                  <ul className="border-t border-line">
                    {found.archetypes.map((a) => (
                      <li key={`${a.format}:${a.slug}`} className="flex items-baseline justify-between gap-3 border-b border-line py-2">
                        <Link prefetch={false} className="font-semibold text-ink hover:underline" href={archetypePath(a.slug, formatQuery(a.format))}>
                          {a.name}
                        </Link>
                        <span className="font-mono text-[11.5px] tracking-[0.04em] text-muted uppercase">{formatLabel(a.format)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          <p className="mt-2 text-[13px] text-muted">Play rates: share of each format&apos;s card lists over the last 12 months.</p>
        </Section>
      )}

      <div className="mt-10 grid items-start gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Section
          id="played-h"
          title="Most played"
          aside={
            <p className="meta">
              {monthRangeLabel(f.from, f.to)} · {now.lists.toLocaleString("en")} card lists
            </p>
          }
          className="min-w-0"
          headClassName="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2"
        >
          <div className="mt-2 mb-3">
            <Segmented
              label="Card type"
              size="sm"
              options={(Object.keys(TYPES) as TypeKey[]).map((k) => ({ label: TYPES[k].label, href: self({ type: k === "all" ? null : k }), active: type === k }))}
            />
          </div>
          {shown.length === 0 ? (
            <p className="text-[14px] text-muted">No card lists in this range.</p>
          ) : (
            <TableScroll label={`Most played ${game} cards, scrolls sideways`}>
              <table className="data-table">
                <caption className="sr-only">Most played {game} cards, {monthRangeLabel(f.from, f.to)}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="hidden w-9 pr-2 text-right sm:table-cell">
                      #
                    </th>
                    <th scope="col" className="pr-2">
                      Card
                    </th>
                    <th scope="col" className="px-2 text-right" title="Share of card lists playing it, main deck or sideboard">
                      Lists
                    </th>
                    <th scope="col" className="px-2 text-right">
                      ±pts
                    </th>
                    <th scope="col" className="hidden px-2 text-right sm:table-cell" title="Archetypes with a list playing it">
                      Archetypes
                    </th>
                    <th scope="col" className="pl-2 text-right">
                      Price
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => {
                    const p = prices.get(r.oracle_id);
                    return (
                      <tr key={r.oracle_id}>
                        <td className="num hidden py-2 pr-2 text-right text-muted sm:table-cell">{i + 1}</td>
                        <th scope="row" className="py-2 pr-2 text-left font-normal">
                          <span className="flex items-center gap-2">
                            <CardLink name={r.name} format={format} query={query} image={r.image_normal} className="truncate font-semibold" />
                            <span className="max-sm:hidden">
                              <ManaCost cost={r.mana_cost} size={13} />
                            </span>
                          </span>
                        </th>
                        <td className="num px-2 py-2 text-right font-semibold">{pct(r.rate, r.rate < 0.1 ? 1 : 0)}</td>
                        <td className="px-2 py-2 text-right whitespace-nowrap">
                          {r.prevRate === null ? <span className="meta">–</span> : <ChangeChip delta={r.rate - r.prevRate} significant={r.significant} />}
                        </td>
                        <td className="num hidden px-2 py-2 text-right text-muted sm:table-cell">{r.archetypes}</td>
                        <td className="num py-2 pl-2 text-right">
                          {p ? (
                            <a className="hover:underline" href={productUrl(currency, p.product_id, r.name)} target="_blank" rel="noopener noreferrer">
                              {money(p.price, currency)}
                            </a>
                          ) : (
                            <span className="text-muted">–</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          )}
          {typed.length > shown.length && (
            <p className="mt-3">
              <Link prefetch={false} className="btn btn-sm" href={self({ all: "1" })}>
                Show all {typed.length.toLocaleString("en")} cards
              </Link>
            </p>
          )}
          <p className="mt-3 text-[13px] text-muted">
            Lists: share of the range&apos;s card lists playing the card (main deck or sideboard); change vs{" "}
            {prev ? monthRangeLabel(prev[0], prev[1]) : "the range before"}: <ChangeKey /> Price: cheapest {marketplace(currency)} {printingNote(format, ce)}.
            Basic lands left out.
          </p>
        </Section>

        <div id="movers-h" className="min-w-0 space-y-10 scroll-mt-20">
          <MoverList title="Rising in play" id="rising-h" rows={rising} format={format} query={query} empty="No card rose beyond normal variation." />
          <MoverList title="Falling" id="falling-h" rows={falling} format={format} query={query} empty="No card fell beyond normal variation." />
          <Section id="more-cards-h" title="More movers" size="sm" className="min-w-0">
            <div className="mt-2">
              <details id="breakout-h" className="arch-fold scroll-mt-20 text-[14px]">
                <summary>
                  <span className="font-semibold text-ink">Breaking out</span>
                  <span className="meta min-w-0 truncate">· {breakoutSummary}</span>
                </summary>
                <div className="pb-4 pt-1">
                  <p className="text-[14px] text-muted">
                    Cards in under {pct(BREAKOUT_MAX_BEFORE, 0)} of the lists before, {BREAKOUT_FACTOR}+ times as often now.
                  </p>
                  <RowList
                    items={breaking}
                    rowKey={(r) => r.oracle_id}
                    empty="No card broke out in this range."
                    emptyClassName="mt-2 text-ui text-muted"
                    listClassName="mt-2 border-t border-line"
                    rowClassName="items-baseline gap-3 py-2"
                    left={(r) => (
                      <span className="min-w-0 truncate">
                        <CardLink name={r.name} format={format} query={query} className="font-semibold" />{" "}
                        <span className="num text-small text-muted">
                          {pct(r.prevRate, 1)} <Arrow /> {pct(r.rate, 1)}
                        </span>
                      </span>
                    )}
                    right={(r) => <ChangeChip delta={r.rate - (r.prevRate ?? 0)} significant />}
                  />
                </div>
              </details>

              <details id="unusual-h" className="arch-fold scroll-mt-20 text-[14px]">
                <summary>
                  <span className="font-semibold text-ink">Unusual winners</span>
                  <span className="meta min-w-0 truncate">· {unusualSummary}</span>
                </summary>
                <div className="pb-4 pt-1">
                  <UnusualWinners rows={unusual} format={format} query={query} bare />
                </div>
              </details>

              <details id="prices-h" className="arch-fold scroll-mt-20 text-[14px]">
                <summary>
                  <span className="font-semibold text-ink">Price moves</span>
                  <span className="meta min-w-0 truncate">· {priceMovesSummary}</span>
                </summary>
                <div className="pb-4 pt-1">
                  <p className="mb-2 text-[14px] text-muted">
                    Among the 150 most played cards: cheapest printing{" "}
                    {currency === "eur"
                      ? "now against its 30-day average (Cardmarket)"
                      : trends.snapshots?.before
                        ? `on ${dateLabel(trends.snapshots.latest)} against ${dateLabel(trends.snapshots.before)} (TCGplayer)`
                        : "a month apart (TCGplayer)"}
                    ; moves of 10% or more, cards from {money(1, currency)}.
                  </p>
                  {moves.length === 0 ? (
                    <p className="text-[14px] text-muted">
                      {currency === "usd" && !trends.snapshots?.before && trends.snapshots
                        ? `USD price history starts ${dateLabel(trends.snapshots.first)}; moves show once it is a month old.`
                        : "No price moved 10% or more."}
                    </p>
                  ) : (
                    <ul className="border-t border-line">
                      {moves.map(({ r, t, change }) => (
                        <li key={r.oracle_id} className="flex items-baseline justify-between gap-3 border-b border-line py-2">
                          <CardLink name={r.name} format={format} query={query} className="min-w-0 truncate font-semibold" />
                          <span className="num shrink-0 text-right text-[14px]">
                            <span className="text-muted">
                              {money(t!.before, currency)} <Arrow /> {money(t!.now, currency)}
                            </span>{" "}
                            <PriceChange change={change} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function MoverList({
  title,
  id,
  note,
  rows,
  format,
  query,
  empty,
}: {
  title: string;
  id: string;
  note?: string;
  rows: Row[];
  format: Parameters<typeof cardPath>[1];
  query: string;
  empty: string;
}) {
  return (
    <Section id={id} title={title} note={note} noteClassName="mt-1">
      <RowList
        items={rows}
        rowKey={(r) => r.oracle_id}
        empty={empty}
        emptyClassName="mt-2 text-ui text-muted"
        listClassName="mt-2 border-t border-line"
        rowClassName="items-baseline gap-3 py-2"
        left={(r) => (
          <span className="min-w-0 truncate">
            <CardLink name={r.name} format={format} query={query} className="font-semibold" />{" "}
            <span className="num text-small text-muted">
              {pct(r.prevRate, 1)} <Arrow /> {pct(r.rate, 1)}
            </span>
          </span>
        )}
        right={(r) => <ChangeChip delta={r.rate - (r.prevRate ?? 0)} significant />}
      />
    </Section>
  );
}

/** Cards in three lists or fewer, one of which made a top 8: what a brewer might try next. */
function UnusualWinners({ rows, format, query, bare = false }: { rows: RareTop[]; format: Parameters<typeof cardPath>[1]; query: string; bare?: boolean }) {
  const body = (
    <>
      <p className={`${bare ? "" : "mt-1 "}text-[14px] text-muted`}>Cards in three lists or fewer in this range, one of them in a top 8; the biggest events first.</p>
      {rows.length === 0 ? (
        <p className="mt-2 text-[14px] text-muted">None in this range.</p>
      ) : (
        <ul className="mt-2 border-t border-line">
          {rows.map((r) => (
            <li key={r.oracle_id} className="border-b border-line py-2">
              <CardLink name={r.name} format={format} query={query} className="font-semibold" />{" "}
              <span className="num text-[13px] text-muted">{r.lists === 1 ? "one list" : `${r.lists} lists`}</span>
              <p className="truncate text-[13px] text-ink-2" title={r.event ?? ""}>
                <Link prefetch={false} href={deckPath(r.deck_id, format)} className="link">
                  {r.archetype ?? "Unclassified"}
                </Link>
                , {placeOf(r.rank_text, r.players, r.event)} · {r.event} · {dateLabel(r.date)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
  if (bare) return body;
  return (
    <Section id="unusual-h" title="Unusual winners">
      {body}
    </Section>
  );
}
