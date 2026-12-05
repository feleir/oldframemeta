import type { Metadata } from "next";
import { Approx, Arrow } from "@/components/ui/Glyph";
import Link from "next/link";
import CardsFilter, { NoCardMatches } from "@/components/CardsFilter";
import FilterBar from "@/components/FilterBar";
import RogueList from "@/components/RogueList";
import ChangeChip from "@/components/ui/ChangeChip";
import Segmented from "@/components/ui/Segmented";
import { monthRangeLabel } from "@/lib/dates";
import { filtersQuery, type SearchParams } from "@/lib/filters";
import { pct, plural } from "@/lib/format";
import { listColors, playedCardNames } from "@/lib/queries";
import ManaSymbol, { manaName } from "@/components/ui/ManaSymbol";
import PageHeader from "@/components/ui/PageHeader";
import Pager from "@/components/ui/Pager";
import Section from "@/components/ui/Section";
import type { CardFilterSpec } from "@/lib/card-filter";
import { cardFilterQuery, pageCardFilter } from "@/lib/card-filter-server";
import { finishSummary } from "@/lib/finishes";
import { DEFAULT_ROGUE_SIZE, ROGUE_SHARE, ROGUE_SIZES, rogueData } from "@/lib/rogue";
import { marketplace } from "@/lib/currency";
import { formatLabel } from "@/lib/formats";
import { printingNote, profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { money } from "@/lib/prices";
import { archetypePath, one, withQuery } from "@/lib/routes";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} rogue decks`,
    description: `${game} Magic: The Gathering decks from outside the established metagame that made the top 8 of real events, and the archetypes breaking out.`,
  };
}

const PER_PAGE = 50;
export default async function RoguePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, first, last, allMonths, format: fmt, currency, ce } = await pageFilters(sp);
  const prof = profile(fmt);
  const PRICES = prof.pricePresets;
  const sizeP = Number(one(sp.size));
  const size = (ROGUE_SIZES as readonly number[]).includes(sizeP) ? sizeP : DEFAULT_ROGUE_SIZE;
  const winsOnly = one(sp.wins) === "1";
  const maxP = Number(one(sp.maxPrice));
  const maxPrice = PRICES.includes(maxP) ? maxP : null;
  const page = Math.max(1, Number(one(sp.page)) || 1);
  // Cards (lib/card-filter.ts): finishes whose list plays them.
  const cf = await pageCardFilter(sp);

  // Colours (`colors=UR`): finishes whose list plays every one of them (its main-deck non-land cards).
  const want = [..."WUBRG"].filter((c) => (one(sp.colors) ?? "").toUpperCase().includes(c));

  const data = await rogueData(f, first, size);
  const listed = await listColors(data.finishes.map((x) => x.lid).filter((x): x is number => x !== null));
  const colors = new Map<number, string>();
  for (const x of data.finishes) {
    if (x.lid !== null && listed.has(x.lid)) colors.set(x.id, listed.get(x.lid)!);
  }
  const shown = data.finishes.filter(
    (x) =>
      (!winsOnly || x.rank_high === 1) &&
      (maxPrice === null || (x.cheapest !== null && x.cheapest <= maxPrice)) &&
      (!cf.matcher.active || cf.matcher.test(x.lid)) &&
      (!want.length || (colors.has(x.id) && want.every((c) => (colors.get(x.id) ?? "").includes(c)))),
  );
  const sum = finishSummary(shown); // the summary counts what the list shows
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE));
  const rows = shown.slice((Math.min(page, pages) - 1) * PER_PAGE, Math.min(page, pages) * PER_PAGE);

  const keep: Record<string, string> = {};
  if (size !== DEFAULT_ROGUE_SIZE) keep.size = String(size);
  if (winsOnly) keep.wins = "1";
  if (maxPrice) keep.maxPrice = String(maxPrice);
  if (want.length) keep.colors = want.join("");
  const href = (spec: CardFilterSpec, range = f) => `/rogue?${cardFilterQuery(range, keep, spec)}`;
  const self = (extra: Record<string, string | null>) => withQuery(href(cf.spec), extra);
  const query = filtersQuery(f);

  return (
    <div>
      <FilterBar path="/rogue" filters={f} months={allMonths} keep={keep} extra={cf.params} />
      <PageHeader kicker={<>Rogue · {formatLabel(fmt)}</>} title="Rogue decks that placed" />

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Segmented
          label="Event size"
          options={ROGUE_SIZES.map((n) => ({
            label: `${n}+ players`,
            href: self({ size: n === DEFAULT_ROGUE_SIZE ? null : String(n) }),
            active: size === n,
          }))}
        />
        <Segmented
          label="Placing"
          options={[
            { label: "Top 8", href: self({ wins: null }), active: !winsOnly },
            { label: "Wins", href: self({ wins: "1" }), active: winsOnly },
          ]}
        />
        <span className="flex flex-wrap items-center gap-2">
          <span aria-hidden="true" className="micro">
            List up to
          </span>
          <Segmented
            label="List price, up to"
            options={[
              {
                label: "Any price",
                href: self({ maxPrice: null }),
                active: maxPrice === null,
              },
              ...PRICES.map((p) => ({
                label: money(p, currency),
                href: self({ maxPrice: String(p) }),
                active: maxPrice === p,
              })),
            ]}
          />
        </span>
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="micro">
            Colours
          </span>
          <span role="group" aria-label="Colours the list plays" className="flex items-center gap-1">
            {[..."WUBRG"].map((c) => {
              const on = want.includes(c);
              const next = on ? want.filter((x) => x !== c) : [...want, c];
              return (
                <Link
                  key={c}
                  prefetch={false}
                  scroll={false}
                  href={self({ colors: next.length ? [..."WUBRG"].filter((x) => next.includes(x)).join("") : null })}
                  aria-label={`${manaName(c)}${on ? " (on)" : ""}`}
                  className={`inline-flex min-h-9 min-w-9 items-center justify-center rounded-[4px] border ${on ? "border-ink bg-sunken" : "border-transparent opacity-45 hover:opacity-100"}`}
                >
                  <ManaSymbol color={c} size={20} />
                </Link>
              );
            })}
          </span>
        </span>
      </div>

      <div className="mt-3">
        <CardsFilter
          action="/rogue"
          spec={cf.spec}
          cards={cf.cards}
          hidden={Object.fromEntries(new URLSearchParams(cardFilterQuery(f, keep, { ...cf.spec, terms: [] })))}
          names={await playedCardNames(f, f.from, f.to)}
          href={href}
          example={prof.exampleCard}
          note={`Only finishes with a card list ${cf.text}; decks without a list drop out.`}
        />
      </div>

      <p className="mt-4 max-w-[70ch] text-[15px] text-ink-2">
        Top-8 finishes at events with {size}+ players by decks from outside the established metagame: archetypes with under {pct(ROGUE_SHARE, 0)} of
        the field in {monthRangeLabel(f.from, f.to)}, the catch-all &ldquo;Rogue&rdquo; archetype and unclassified decks.{" "}
        <b className="num text-ink">{sum.finishes}</b>
        {shown.length < data.finishes.length ? ` of ${data.finishes.length} finishes match the filters, ` : " finishes, "}
        by <b className="num text-ink">{plural(sum.archetypes, "archetype")}</b>, <b className="num text-ink">{plural(sum.wins, "win")}</b>.
      </p>

      <div className="mt-8 grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
        <Section id="finishes-h" title={<>Results <span className="num text-[0.75em] text-muted">{shown.length}</span></>} className="min-w-0">
          {rows.length === 0 ? (
            cf.matcher.active ? (
              <div className="py-3">
                <NoCardMatches
                  spec={cf.spec}
                  cards={cf.cards}
                  href={href}
                  allTime={f.from > first || f.to < last ? href(cf.spec, { ...f, from: first, to: last }) : null}
                  what="No rogue finish has a list"
                />
              </div>
            ) : (
              <p className="py-3 text-[14px] text-muted">No rogue finishes match. Try a smaller event size or a longer range.</p>
            )
          ) : (
            <div className="mt-2">
              <RogueList finishes={rows} query={query} currency={currency} format={fmt} colors={colors} />
            </div>
          )}
          <Pager page={page} pages={pages} href={(n) => self({ page: String(n) })} />
        </Section>

        <Section id="breakouts-h" title="Breakouts" size="sm" as="aside" className="min-w-0">
          <p className="mt-1 text-[14px] text-muted">
            Archetypes under {pct(ROGUE_SHARE, 0)} of the field
            {data.prevLabel ? ` in ${monthRangeLabel(data.prevLabel[0], data.prevLabel[1])}` : ""} that are growing now (10+ decks).
          </p>
          {data.breakouts.length === 0 ? (
            <p className="mt-2 text-[14px] text-muted">None in this range.</p>
          ) : (
            <ul className="mt-2">
              {data.breakouts.map(({ arch, c }) => (
                <li key={arch.slug} className="flex items-center justify-between gap-2 border-b border-line py-2">
                  <span className="min-w-0">
                    <Link prefetch={false} className="link font-semibold" href={archetypePath(arch.slug, query)}>
                      {arch.name}
                    </Link>{" "}
                    <span className="num text-[13px] text-muted">
                      {pct(c.a)} <Arrow /> {pct(c.b)}
                    </span>
                  </span>
                  <ChangeChip delta={c.b - c.a} significant={c.significant} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      <p className="mt-4 text-[13px] text-muted">
        Decks with a card list open on this site; decks without one and events open on {prof.sources.replace(" and ", " or ")}. Price: the list at each card&apos;s cheapest {marketplace(currency)}{" "}
        {printingNote(fmt, ce)}; <Approx /> when a card has no price; &ldquo;deck&rdquo; when we have no card list for it.
      </p>
    </div>
  );
}
