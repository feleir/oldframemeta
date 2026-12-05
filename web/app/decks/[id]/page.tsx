import type { Metadata } from "next";
import Link from "next/link";
import CardLink from "@/components/CardLink";
import Curve from "@/components/deck/Curve";
import DeckExportActions from "@/components/deck/DeckExportActions";
import DeckGroup from "@/components/deck/Group";
import CarryLink from "@/components/site/CarryLink";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import Breadcrumb from "@/components/ui/Breadcrumb";
import { Approx, Arrow } from "@/components/ui/Glyph";
import ManaCost from "@/components/ui/ManaCost";
import Section from "@/components/ui/Section";
import TopDeckCredit from "@/components/ui/TopDeckCredit";
import RowList from "@/components/ui/RowList";
import { cardKeyOf, isRawKey } from "@/lib/cards";
import { marketplace, productUrl, wantsListText, type Currency } from "@/lib/currency";
import { compare, deckText, grouped, tcgplayerMassEntry, totals, type ListCard } from "@/lib/decklist";
import { dateLabel } from "@/lib/dates";
import { addMonths } from "@/lib/filters";
import { formatLabel, priceBasis, printingNote } from "@/lib/formats";
import { pct, sourceLabel } from "@/lib/format";
import { money } from "@/lib/prices";
import { deckCards, NO_FILTERS, typicalList, type ArchetypeCardRate, type eventDecks } from "@/lib/queries";
import type { GameFormat } from "@/lib/mode";
import { isLeague, placeOf, placeShort } from "@/lib/finishes";
import { archetypePath, deckPath, eventPath, formatQuery, inFormat } from "@/lib/routes";
import { POINT_BUDGET } from "@/lib/oldschool";
import { STAPLE_SHARE, UNUSUAL_SHARE } from "@/lib/thresholds";
import RulesPanel from "./RulesPanel";
import { loadDeck } from "./_lib/load";
import { shareImageMeta } from "@/lib/site";
import { tableHash } from "@/lib/table-view";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { deck, format, cards, currency, ce } = await loadDeck((await params).id);
  const t = totals(cards.map(toList));
  const who = deck.player || "Unknown player";
  const id = (await params).id;
  return {
    title: `${deck.archetype ?? "Deck"} by ${who}, ${placeShort(deck.rank_text, deck.event)} at ${deck.event ?? "an event"}`,
    description: `${formatLabel(format)} ${deck.archetype ?? "deck"} by ${who}: ${placeOf(deck.rank_text, deck.players, deck.event)} at ${deck.event}, ${dateLabel(deck.date)}.${
      cards.length ? ` Card list with prices (${money(t.price, currency)} at the ${priceBasis(format, ce)}) and how it compares with other ${deck.archetype ?? ""} lists.` : ""
    }`,
    // Same segment as ./opengraph-image.tsx: the URL carries the format (unfurl bots send no cookies); the image has no prices.
    ...shareImageMeta(`/decks/${id}/opengraph-image`, format, `${deck.archetype ?? "Deck"}: placing and key cards`),
  };
}

const toList = (c: Awaited<ReturnType<typeof deckCards>>[number]): ListCard => ({
  board: c.board,
  name: c.name,
  qty: c.qty,
  type_line: c.type_line,
  key: cardKeyOf({ oracle_id: c.oracle_id, name: c.raw_name }),
  price: c.price,
});

export default async function DeckPage({ params }: Props) {
  const data = await loadDeck((await params).id);
  const { deck, cards, format, currency, ce, slug } = data;
  const game = formatLabel(format);
  const list = cards.map(toList);
  const main = list.filter((c) => c.board === "main");
  const side = list.filter((c) => c.board === "side");
  const tMain = totals(main);
  const tSide = totals(side);
  const total = tMain.price + tSide.price;
  const missing = tMain.missing + tSide.missing;
  // card_prices.original_* is each card's first printing (scraper/cards.py set_originals: Alpha for Power). In Premodern
  // that is a collector's number worth a line; in Old School it reads as a second deck price many times the real one
  // (Alpha Power), and the Rules panel already gives the price that matters there, in 93/94 printings (Swedish).
  const first = format === "oldschool" ? null : cards.reduce((a, c) => a + (c.original ?? 0) * c.qty, 0);
  const firstText =
    first === null ? null : (
      <>
        {cards.some((c) => c.original === null) ? <Approx /> : null}
        {money(first, currency)}
      </>
    );
  const basis = priceBasis(format, ce);
  const byKey = new Map(cards.map((c) => [`${c.board}:${cardKeyOf({ oracle_id: c.oracle_id, name: c.raw_name })}`, c]));
  const cmp = compare(main, data.rates);
  const sideCmp = compare(side, data.side);
  const curve = curveOf(cards.filter((c) => c.board === "main" && !/Land/.test(c.type_line ?? "") && c.cmc !== null));
  const text = deckText(list);
  const fmtQuery = formatQuery(format);
  const deckHref = (id: number) => deckPath(id, format);
  const archLink = archetypePath(slug, fmtQuery);
  const sourceUrl = deck.list_url ?? deck.url;
  const sourceName = sourceLabel(deck.list_source ?? deck.source);
  const typeOf = new Map(main.map((c) => [c.name, c.type_line]));
  const tableLink = `/table#${tableHash(
    { arch: deck.archetype_id !== null ? slug : null, format, deck: deck.id, name: `${deck.archetype ?? "Deck"} by ${deck.player || "Unknown player"}`, lines: list.map(({ name, qty, board }) => ({ name, qty, board })) },
    (name) => typeOf.get(name),
  )}`;
  const deckMonth = deck.date?.slice(0, 7) ?? null;
  const typicalForCompare =
    cards.length > 0 && deck.archetype_id !== null && deckMonth
      ? await typicalList(deck.archetype_id, NO_FILTERS, addMonths(deckMonth, format === "oldschool" ? -11 : -2), deckMonth)
      : null;
  const compareTypicalHref =
    typicalForCompare !== null && typicalForCompare !== deck.id && typicalForCompare !== deck.lid
      ? inFormat(`/compare?d=${deck.id}&d=${typicalForCompare}`, format)
      : null;

  return (
    <div className="space-y-12">
      <div>
        {/* The way back carries the filters this tab was looking at (CarryLink). */}
        <Breadcrumb
          items={[
            { label: "Archetypes", href: inFormat("/archetypes", format), carry: format },
            { label: deck.archetype ?? "Unclassified", href: archLink, carry: format },
            { label: deck.player || "Deck" },
          ]}
        />
        <p className="kicker">
          {placeOf(deck.rank_text, deck.players, deck.event)} · {dateLabel(deck.date)} · {game}
          {deck.platform === "mtgo" ? " · MTGO" : ""}
        </p>
        <h1 className="mt-1.5 flex flex-wrap items-center gap-x-3 text-[36px] leading-[1.05] tracking-[-0.02em] md:text-[52px]">
          <ArchetypeSwatch name={deck.archetype ?? "Unclassified"} className="h-3.5 w-3.5" />
          {deck.archetype ?? "Unclassified"}
        </h1>
        <p className="mt-2 max-w-[70ch] text-[15px] text-ink-2 md:text-[17px]">
          {deck.player || "Unknown player"} at{" "}
          <Link prefetch={false} href={eventPath(deck.event_id, format)} className="link">
            {deck.event}
          </Link>
          {deck.event_url ? (
            <>
              {" "}
              <a
                href={deck.event_url}
                target="_blank"
                rel="noopener noreferrer"
                className="link text-[14px] text-muted"
                aria-label={`Event on ${sourceLabel(deck.source)}`}
              >
                ({sourceLabel(deck.source)}
                <Arrow dir="out" className="ml-0.5 opacity-70" />)
              </a>
            </>
          ) : null}
          {deck.variant && deck.variant !== deck.archetype ? <span className="text-muted"> · listed as {deck.variant}</span> : null}
        </p>

        <div className="ledger mt-4" style={{ ["--ledger-cols" as string]: 4 }}>
          <div>
            <p className="micro">Placing</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{placeShort(deck.rank_text, deck.event)}</p>
            <p className="num mt-0.5 text-[13.5px] text-muted">
              {isLeague(deck.event) ? "a league list: no standings" : deck.players ? `of ${deck.players} players` : "players not reported"}
              {deck.wins !== null && deck.losses !== null ? (
                <span title={`Match wins and losses (Swiss and playoff; byes not counted)${deck.source === "topdeck" ? ", draws apart" : ""}, from ${sourceLabel(deck.source)}`}>
                  {" "}
                  · {deck.wins}–{deck.losses}
                  {deck.draws ? `–${deck.draws}` : ""} in matches
                </span>
              ) : null}
            </p>
          </div>
          <div>
            <p className="micro">List price</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">
              {cards.length ? (
                <>
                  {missing ? <Approx label="about " /> : null}
                  {money(total, currency)}
                </>
              ) : (
                "–"
              )}
            </p>
            {/* The printing policy names the total. Premodern adds the first printings' price for collectors, from 768 px (on phones it would
                read as the deck's price, so it moves to the note below). */}
            <p className="num mt-0.5 text-[13.5px] text-muted">
              {!cards.length ? (
                "no card list"
              ) : firstText ? (
                <>
                  <span className="max-md:hidden">{firstText} in first printings</span>
                  <span className="md:hidden">{basis}</span>
                </>
              ) : (
                basis
              )}
            </p>
          </div>
          <div>
            <p className="micro">Main deck</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{cards.length ? tMain.count : "–"}</p>
            {/* A list under 60 is shown as the source lists it (a card the source left out), not padded. */}
            <p className="num mt-0.5 text-[13.5px] text-muted">
              {cards.length ? money(tMain.price, currency) : ""}
              {cards.length > 0 && tMain.count < 60 ? " · under 60 as listed" : ""}
            </p>
          </div>
          <div>
            <p className="micro">Sideboard</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{cards.length ? tSide.count : "–"}</p>
            <p className="num mt-0.5 text-[13.5px] text-muted">{cards.length ? money(tSide.price, currency) : ""}</p>
          </div>
        </div>

        {data.xpoints && <XpointsLine xp={data.xpoints} format={format} />}

        <div className="mt-4 flex flex-wrap items-start gap-2">
          {cards.length > 0 && (
            <>
              <a className="btn btn-sm btn-primary" href={tableLink}>
                Table view
              </a>
              <Link prefetch={false} className="btn btn-sm" href={inFormat(`/build?deck=${deck.id}`, format)}>
                Open in builder
              </Link>
              {compareTypicalHref && (
                <Link prefetch={false} className="btn btn-sm" href={compareTypicalHref}>
                  Compare with typical list
                </Link>
              )}
              <DeckExportActions
                text={text}
                name={`${deck.archetype ?? "deck"}-${deck.player ?? "player"}`}
                buy={currency === "eur" ? { wants: wantsListText(list) } : { tcgplayer: tcgplayerMassEntry(list) }}
              />
            </>
          )}
          {sourceUrl && (
            <a className="btn btn-sm" href={sourceUrl} target="_blank" rel="noopener noreferrer">
              On {sourceName}
              <Arrow dir="out" className="ml-1 opacity-70" />
            </a>
          )}
        </div>
      </div>

      {cards.length === 0 ? (
        <div className="space-y-10">
          <section className="panel max-w-3xl pt-3">
            <p className="text-[17px]">
              {deck.source === "topdeck" ? (
                <>
                  No card list was published for this deck on{" "}
                  <a className="link" href={deck.url ?? "https://topdeck.gg"} target="_blank" rel="noopener noreferrer">
                    TopDeck.gg
                    <Arrow dir="out" className="ml-0.5 opacity-70" />
                  </a>
                  .
                </>
              ) : deck.url ? (
                <>
                  This deck&apos;s list is on{" "}
                  <a className="link" href={deck.url} target="_blank" rel="noopener noreferrer">
                    {sourceLabel(deck.source)}
                    <Arrow dir="out" className="ml-0.5 opacity-70" />
                  </a>
                  .
                </>
              ) : (
                "No card list for this deck."
              )}
            </p>
            <p className="mt-1.5 text-[14.5px] text-ink-2">
              {deck.source === "topdeck"
                ? "So it has no prices or comparison here, and no archetype unless the same deck was reported to tcdecks.net or MTGTop8: without one it is in its event's standings but not in the shares."
                : `This site doesn't have it yet: the refresh job reads the lists from tcdecks' deck pages a batch a day, newest first, and this one hasn't been read, so it has no prices or comparison here. It still counts in the ${deck.archetype ?? ""} share of the field.`}
              {data.typical !== null && (
                <>
                  {" "}
                  The {deck.archetype} list closest to the average of those months:{" "}
                  <Link prefetch={false} className="link" href={deckHref(data.typical)}>
                    open it
                    <Arrow />
                  </Link>
                </>
              )}
            </p>
          </section>
          {deck.archetype_id !== null && <ArchetypeShape rates={data.rates} side={data.side} name={deck.archetype ?? ""} months={data.months} format={format} />}
        </div>
      ) : (
        <div className="grid items-start gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <Section id="list-h" sectionId="card-list" title="Card list" size="none" className="min-w-0 scroll-mt-20" titleClassName="sr-only">
            {/* The price column is the line's total, which a newcomer can read as the price of one copy. */}
            <p className="meta mb-2 flex justify-between gap-3 text-[12px]">
              <span>Copies · card</span>
              <span>Price for all the copies (under it: one copy)</span>
            </p>
            <div className="grid gap-x-10 md:grid-cols-2">
              <div>
                {grouped(main).map((g) => (
                  <DeckGroup key={g.group} title={g.group} count={g.count}>
                    {g.cards.map((c) => (
                      <CardRow key={c.key} c={byKey.get(`main:${c.key}`)!} format={format} currency={currency} />
                    ))}
                  </DeckGroup>
                ))}
              </div>
              <div>
                {side.length > 0 && (
                  <DeckGroup title="Sideboard" count={tSide.count}>
                    {side.map((c) => (
                      <CardRow key={c.key} c={byKey.get(`side:${c.key}`)!} format={format} currency={currency} />
                    ))}
                  </DeckGroup>
                )}
                {curve.some((n) => n > 0) && <Curve curve={curve} caption="Mana curve · non-land main deck" />}
              </div>
            </div>
            <p className="mt-4 max-w-[75ch] text-[13px] text-muted">
              {currency === "eur"
                ? "Buy on Cardmarket copies the list and opens your Wants lists: create a list, choose Import, paste. "
                : "Buy on TCGplayer opens its mass entry with the whole list. "}
              The copied list pastes into MTGO and most deck tools. Prices: one copy at the cheapest {marketplace(currency)} {printingNote(format, ce)} × copies;{" "}
              <Approx /> when a card has no price.
              {firstText && <span className="md:hidden"> In first printings (each card&apos;s first set): {firstText}.</span>}
            </p>
          </Section>

          <div className="min-w-0 space-y-10">
            {data.rules && cards.length > 0 && (
              <RulesPanel
                cards={cards.map((c) => ({ name: c.name, qty: c.qty, board: c.board, oracle_id: c.oracle_id }))}
                rules={data.rules}
                points={data.allPoints}
                eventRuleset={data.ruleset}
                ce={ce}
              />
            )}
            {deck.archetype_id !== null && (
              <Section id="cmp-h" title={<>Against other {deck.archetype} lists</>}>
                {!cmp ? (
                  <p className="mt-2 text-[14px] text-muted">Too few {deck.archetype} lists around this date to compare with.</p>
                ) : (
                  <>
                    <p className="mt-1 text-[14px] text-muted">
                      Its {data.rates[0]?.total ?? 0} lists over the {data.months} months up to {dateLabel(deck.date).replace(/^\d+ /, "")}, this one included.{" "}
                      {cmp.shared} of the {tMain.count} main-deck cards are ones most of them play.
                    </p>
                    <CmpList title="Unusual here" note={`main deck, in under ${pct(UNUSUAL_SHARE, 0)} of the lists`} rows={cmp.unusual.map((u) => ({ name: u.name, key: u.key, right: `${u.qty}× · ${pct(u.share, 0)}` }))} format={format} />
                    <CmpList title="Left out" note={`in ${pct(STAPLE_SHARE, 0)}+ of the lists, not in this main deck`} rows={cmp.missing.map((m) => ({ name: m.name, key: m.key, right: `${pct(m.share, 0)} · ${m.avg.toFixed(1)}×` }))} format={format} />
                    {sideCmp && sideCmp.unusual.length > 0 && (
                      <CmpList title="Unusual in the sideboard" note={`in under ${pct(UNUSUAL_SHARE, 0)} of the sideboards`} rows={sideCmp.unusual.map((u) => ({ name: u.name, key: u.key, right: `${u.qty}× · ${pct(u.share, 0)}` }))} format={format} />
                    )}
                    <p className="mt-3">
                      <CarryLink format={format} className="link text-[14px]" href={`${archLink}#results`}>
                        All {deck.archetype} results
                        <Arrow />
                      </CarryLink>
                    </p>
                  </>
                )}
              </Section>
            )}
            <EventPanel decks={data.field} current={deck.id} event={deck.event} eventHref={eventPath(deck.event_id, format)} deckHref={deckHref} currency={currency} />
          </div>
        </div>
      )}
      {cards.length === 0 && <EventPanel decks={data.field} current={deck.id} event={deck.event} eventHref={eventPath(deck.event_id, format)} deckHref={deckHref} currency={currency} />}
      {deck.source === "topdeck" && <TopDeckCredit />}
    </div>
  );
}

/**
 * A deck without a list: what its archetype's lists played over the same months, so the page still
 * answers "what is this deck": main-deck cards in half of the lists or more, sideboard cards in a
 * third or more, with copies when played. Labelled as the archetype's, not this deck's.
 */
function ArchetypeShape({ rates, side, name, months, format }: { rates: ArchetypeCardRate[]; side: ArchetypeCardRate[]; name: string; months: number; format: GameFormat }) {
  const total = rates[0]?.total ?? 0;
  if (total < 5) return null;
  const pick = (rs: ArchetypeCardRate[], min: number) =>
    rs
      .filter((r) => r.lists / total >= min)
      .sort((a, b) => b.lists - a.lists || a.name.localeCompare(b.name))
      .map((r) => ({ ...r, share: r.lists / total, avg: r.copies / r.lists }));
  const main = pick(rates, 0.5);
  const sb = pick(side, 1 / 3);
  const row = (r: ReturnType<typeof pick>[number]) => (
    <li key={r.key} className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-line py-1.5 text-[14.5px]">
      <span className="num text-right text-ink-2">{r.avg.toFixed(1)}</span>
      <span className="flex min-w-0 items-center gap-2">
        {isRawKey(r.key) ? (
          <span className="truncate">{r.name}</span>
        ) : (
          <CardLink name={r.name} format={format} className="truncate" />
        )}
        <span className="max-sm:hidden">
          <ManaCost cost={r.mana_cost} size={13} />
        </span>
      </span>
      <span className="num text-right text-[13px] text-muted">{pct(r.share, 0)}</span>
    </li>
  );
  return (
    <Section id="shape-h" title={<>What {name} lists played then</>}>
      <p className="mt-1 mb-4 max-w-[70ch] text-[14px] text-muted">
        Not this deck&apos;s list: the cards in most of the {total} {name} lists over the {months} months up to it. First column: copies when played; last: share
        of the lists playing it.
      </p>
      <div className="grid gap-x-10 md:grid-cols-2">
        <div>
          {grouped(main.map((r) => ({ board: "main" as const, name: r.name, qty: 1, type_line: r.type_line, key: r.key, price: null }))).map((g) => (
            <DeckGroup key={g.group} title={g.group} count={g.cards.length}>
              {g.cards.map((c) => row(main.find((r) => r.key === c.key)!))}
            </DeckGroup>
          ))}
        </div>
        <div>
          {sb.length > 0 && (
            <DeckGroup title="Sideboard" count={sb.length}>
              {sb.map(row)}
            </DeckGroup>
          )}
        </div>
      </div>
      <p className="mt-1 text-[13px] text-muted">Group counts are cards, not copies. Main deck: cards in half of the lists or more; sideboard: a third or more.</p>
    </Section>
  );
}

function CardRow({ c, format, currency }: { c: Awaited<ReturnType<typeof deckCards>>[number]; format: GameFormat; currency: Currency }) {
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-line py-1.5 text-[14.5px]">
      <span className="num text-right text-ink-2">{c.qty}</span>
      <span className="flex min-w-0 items-center gap-2">
        {c.oracle_id ? (
          <CardLink name={c.name} format={format} image={c.image_normal} className="truncate" />
        ) : (
          <span className="truncate text-ink">{c.name}</span>
        )}
        <span className="max-sm:hidden">
          <ManaCost cost={c.mana_cost} size={13} />
        </span>
      </span>
      <span className="num text-right text-[13.5px] text-ink-2">
        {c.price === null ? (
          <span className="text-muted">–</span>
        ) : (
          <a className="hover:underline" href={productUrl(currency, c.product_id, c.name)} target="_blank" rel="noopener noreferrer" title={`${money(c.price, currency)} each`}>
            {money(c.price * c.qty, currency)}
            {/* The price of one copy, readable without hover (phones). */}
            {c.qty > 1 && <span className="block text-[11.5px] leading-[1.1] text-muted">{money(c.price, currency)} each</span>}
          </a>
        )}
      </span>
    </li>
  );
}

/**
 * An X-point deck's points (Old School events with a 10-point budget): the total against the budget
 * and the pointed cards behind it, linking to the X-points page. Over the budget is flagged as a
 * data check (a list misread, or the event's own variant of the list), never as a breach.
 */
function XpointsLine({ xp, format }: { xp: { points: number; cards: { card: string; copies: number; points: number }[] }; format: GameFormat }) {
  const over = xp.points > POINT_BUDGET;
  return (
    <p className="mt-4 max-w-[75ch] text-[14.5px] text-ink-2">
      <span className="inline-flex items-baseline gap-1.5 rounded-[3px] border border-line-strong px-2 py-0.5 align-baseline">
        <span className="micro">X-points</span>
        <b className="num font-serif text-[17px] text-ink">
          {xp.points} of {POINT_BUDGET}
        </b>
        <span className="text-[13px]">points</span>
      </span>{" "}
      {xp.cards.length === 0
        ? "No pointed cards."
        : xp.cards.map((c, i) => (
            <span key={c.card}>
              {i > 0 ? ", " : ""}
              <CardLink name={c.card} format={format} tone="link" />{" "}
              <span className="num text-muted">
                {c.copies > 1 ? `${c.copies}× ` : ""}
                {c.points}
              </span>
            </span>
          ))}
      {over ? <span className="text-muted"> · over the budget: the list may be misread.</span> : null}{" "}
      <Link prefetch={false} href={inFormat("/xpoints", "oldschool")} className="link text-[13px] whitespace-nowrap">
        The points list
        <Arrow />
      </Link>
    </p>
  );
}

/** Main-deck non-land cards by mana value: 0–1, 2, 3, 4, 5, 6+. */
function curveOf(cards: { cmc: number | null; qty: number }[]): number[] {
  const out = [0, 0, 0, 0, 0, 0];
  for (const c of cards) out[Math.min(5, Math.max(0, Math.round(c.cmc ?? 0) - 1))] += c.qty;
  return out;
}

function CmpList({ title, note, rows, format }: { title: string; note: string; rows: { name: string; key: string; right: string }[]; format: GameFormat }) {
  return (
    <div className="mt-4">
      <h3 className="micro">
        {title} <span className="tracking-normal normal-case">· {note}</span>
      </h3>
      <RowList
        items={rows.slice(0, 12)}
        rowKey={(r) => r.key}
        emptyClassName="mt-1 text-ui text-muted"
        listClassName="mt-1 border-t border-line"
        rowClassName="items-baseline gap-3 py-1.5 text-ui"
        left={(r) => (isRawKey(r.key) ? <span className="truncate">{r.name}</span> : <CardLink name={r.name} format={format} className="truncate" />)}
        right={(r) => <span className="num shrink-0 text-small text-muted">{r.right}</span>}
      />
    </div>
  );
}

function EventPanel({
  decks,
  current,
  event,
  eventHref,
  deckHref,
  currency,
}: {
  decks: Awaited<ReturnType<typeof eventDecks>>;
  current: number;
  event: string | null;
  eventHref: string;
  deckHref: (id: number) => string;
  currency: Currency;
}) {
  if (decks.length < 2) return null;
  return (
    <Section id="event-h" title="Same event">
      <p className="mt-1 truncate text-[14px] text-muted" title={event ?? ""}>
        <Link prefetch={false} href={eventHref} className="hover:underline">{event}</Link> · {decks.length} reported decks
      </p>
      <ul className="mt-2 border-t border-line">
        {decks.slice(0, 16).map((d) => (
          <li key={d.id} className={`grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-baseline gap-x-2 border-b border-line py-1.5 text-[14.5px] ${d.id === current ? "bg-sunken" : ""}`}>
            <span className="font-mono text-[12px] tracking-[0.04em] text-ink-2 uppercase">{placeShort(d.rank_text, event)}</span>
            <span className="min-w-0 truncate">
              {d.id === current ? (
                <b aria-current="page">{d.archetype ?? "Unclassified"}</b>
              ) : d.lid === null ? (
                <span className="font-semibold text-ink-2" title="No card list">
                  {d.archetype ?? "Unclassified"}
                </span>
              ) : (
                <Link prefetch={false} href={deckHref(d.id)} className="font-semibold text-ink hover:underline">
                  {d.archetype ?? "Unclassified"}
                </Link>
              )}
              <span className="text-muted"> · {d.player || "Unknown"}</span>
            </span>
            <span className="num text-right text-[13px] text-ink-2">
              {d.cheapest !== null ? (
                <>
                  {d.missing ? <Approx label="about " /> : null}
                  {money(d.cheapest, currency)}
                </>
              ) : (
                <span className="text-muted">–</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {decks.length > 16 && <p className="meta mt-2">And {decks.length - 16} more.</p>}
    </Section>
  );
}
