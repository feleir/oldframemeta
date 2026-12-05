// Budget: which archetypes a budget buys. A picker of round budgets with live counts ("8 fit · +6":
// by the median list, and more by lists under the budget that placed; lib/budget.ts), the archetypes
// whose median list fits (range strips on a shared scale: twice the budget, or the profile's scale
// for "Any"), then, as their own group, those over the budget at the median that fit by placed lists,
// priced by the cheapest of them; the cheapest lists that made a top 8, and the prices to watch
// (neutral ink: green and red mean share significance elsewhere). Phones show 3 archetypes per group
// before "Show all". With cards in Your cards (or ticked owned in the builder), the browser adds what each
// archetype's typical list still costs and a "Cheapest to finish" order (components/budget/CollectionPrices.tsx);
// the page itself is the same for everyone.
import type { Metadata } from "next";
import Link from "next/link";
import { priceMismatchNote } from "@/lib/rulesets";
import CardLink from "@/components/CardLink";
import CollectionPrices, { FinishSort, RowFinish, SortedRows } from "@/components/budget/CollectionPrices";
import MyCardsButton from "@/components/collection/MyCardsButton";
import DeckLink from "@/components/DeckLink";
import FilterBar from "@/components/FilterBar";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import ColorPips from "@/components/ui/ColorPips";
import { Arrow } from "@/components/ui/Glyph";
import PhoneShowAll from "@/components/ui/PhoneShowAll";
import PriceChange from "@/components/ui/PriceChange";
import RangeStrip from "@/components/ui/RangeStrip";
import Segmented from "@/components/ui/Segmented";
import Section from "@/components/ui/Section";
import { filtersQuery, type SearchParams } from "@/lib/filters";
import { pct } from "@/lib/format";
import { money } from "@/lib/prices";
import {
  archetypeCostDrivers,
  archetypeExtrasIn,
  archetypes,
  cardPriceDate,
  cardTrends,
  fieldCounts,
  fieldListPrices,
} from "@/lib/queries";
import { placeOf } from "@/lib/finishes";
import { budgetGroups, budgetPicker, budgetRows, cheapestFinishes, MIN_PLACED_UNDER, watchIds, watchList, type BudgetFit, type BudgetRow } from "@/lib/budget";
import { archetypePath, one, withQuery } from "@/lib/routes";
import { slugify } from "@/lib/slug";
import { notFound } from "next/navigation";
import { CURRENCIES, marketplace, type Currency } from "@/lib/currency";
import { dateLabel, monthRangeLabel } from "@/lib/dates";
import { budgetSettings, formatLabel, printingNote, profile } from "@/lib/formats";
import { currentFormat, type GameFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} on a budget`,
    description: `Which winning ${game} Magic: The Gathering decks fit your budget, what makes each one expensive, and the cheapest lists that made top 8.`,
  };
}

const CHEAP_FINISHES = 8;

type Row = BudgetRow;

export default async function BudgetPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, allMonths, format: fmt, currency, ce } = await pageFilters(sp);
  const conf = budgetSettings(fmt, ce); // lib/formats.ts: budgets (dearer for Old School without CE), default, scale, thresholds
  if (!conf) notFound();
  const BUDGETS = conf.presets;
  const MIN_LISTS = conf.minLists; // priced lists an archetype needs before its median counts
  const FINISH_PLAYERS = conf.finishPlayers;
  const ANY_SCALE = conf.anyScale; // the strips' right end for "Any" (dearer lists fade out past it)
  const bRaw = one(sp.budget);
  const budget: number | null = bRaw === "any" ? null : BUDGETS.includes(Number(bRaw)) ? Number(bRaw) : conf.default;

  // Independent queries run together (cold starts are frequent on a machine that stops when idle).
  const [counts, lists, driverRows, archs, priceDate, extras] = await Promise.all([
    fieldCounts(f, f.from, f.to),
    fieldListPrices(f, f.from, f.to, currency),
    archetypeCostDrivers(f, f.from, f.to, currency),
    archetypes(),
    cardPriceDate(currency),
    archetypeExtrasIn(f, f.from, f.to, currency), // mana colours per archetype
  ]);
  const nameOf = new Map(archs.map((a) => [a.id, a.name]));
  const rows = budgetRows({ archs, counts, lists, drivers: driverRows, extras, minLists: MIN_LISTS, finishPlayers: FINISH_PLAYERS });
  // Fits by its median list, or (`placed`, a group of its own) by MIN_PLACED_UNDER+ top-8 lists under the budget.
  const { fitting, fits, placed } = budgetGroups(rows, budget);
  const cheapFinishes = cheapestFinishes(lists, budget, FINISH_PLAYERS, CHEAP_FINISHES);
  const watched = watchIds(fitting);
  const { trends, snapshots } = await cardTrends(watched, currency);
  const watch = watchList(fitting, trends);
  // USD trends need a snapshot a month old (Scryfall carries no average): say so until there is one.
  const noHistoryYet = watch.length === 0 && watched.length > 0 && snapshots !== null && snapshots.before === null;

  const keep: Record<string, string> = budget === conf.default ? {} : { budget: budget === null ? "any" : String(budget) };
  const self = (b: string | null) => withQuery(`/budget?${filtersQuery(f)}`, { budget: b });
  const query = filtersQuery(f);
  const budgetText = budget === null ? "any budget" : money(budget, currency);
  const rowProps = { fmt, currency, query, budget, scale: budget === null ? ANY_SCALE : 2 * budget, zero: currency === "usd" ? "$0" : "€0" };
  const short = CURRENCIES.find((c) => c.key === currency)?.short ?? "EUR";
  const picker = budgetPicker(rows, BUDGETS, conf.default, budget, currency, self);
  const anyPlaced = picker.some((o) => o.more > 0);

  return (
    <div>
      <FilterBar path="/budget" filters={f} months={allMonths} keep={keep} />
      <section aria-labelledby="budget-h" className="grid gap-3.5 pt-1">
        <p className="kicker">
          Budget · {formatLabel(fmt)} · {marketplace(currency)} {short}
        </p>
        <h1 id="budget-h" className="max-w-[30ch] text-[32px] leading-[1.1] tracking-[-0.015em] md:text-[40px]">
          What can I play for my budget?
        </h1>
        <p className="max-w-[62ch] text-[16px] leading-[1.55] text-ink-2 md:text-[17px]">
          Archetypes whose median list costs up to your budget, or with {MIN_PLACED_UNDER}+ lists under it that made a top 8 at {FINISH_PLAYERS}+ player events,
          most played first. Each card at its cheapest {marketplace(currency)} {printingNote(fmt, ce)}
          {priceDate ? ` (${dateLabel(priceDate)})` : ""}, main deck and sideboard.{" "}
          {priceMismatchNote(f.rules) ? `${priceMismatchNote(f.rules)} ` : ""}
          <Link prefetch={false} className="link" href={fmt === "oldschool" ? "/guide#oldschool" : "/guide"}>
            {fmt === "oldschool" ? "Proxies, rule sets and cheaper ways into Old School" : "New to Premodern? Start here"}
          </Link>
        </p>
        <Segmented
          layout="rich"
          landmark
          label="Budget"
          className="mt-1 max-w-[720px]"
          options={picker.map((o) => ({
            key: o.key,
            href: o.href,
            active: o.active,
            title: o.title,
            "aria-label": o.title,
            label: (active) => (
              <>
                <b className="num font-serif text-[17px] leading-none font-semibold min-[400px]:text-[19px] sm:text-[22px]">{o.label}</b>
                <span className={`font-mono text-[11.5px] leading-[1.2] font-medium sm:text-[12px] ${active ? "text-bg" : "text-muted"}`}>
                  {o.note}
                  {o.more > 0 && (
                    <>
                      <span className="max-sm:hidden"> · </span>
                      <br className="sm:hidden" />+{o.more}
                    </>
                  )}
                </span>
              </>
            ),
          }))}
        />
        {anyPlaced && (
          <p className="-mt-1.5 text-[13px] text-muted">
            Fit: archetypes whose median list costs up to the budget. +N: more whose median is over it, with {MIN_PLACED_UNDER}+ lists under it that made a top 8.
          </p>
        )}
        <p className="text-[14px] lg:hidden">
          <a href="#cheap-h" className="link">
            Cheapest lists that made top 8 <Arrow dir="down" />
          </a>
        </p>
      </section>

      <div className="mt-8 grid items-start gap-x-12 gap-y-10 lg:mt-10 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
        <CollectionPrices
          slugs={fitting.map((r) => r.slug)}
          query={query}
          format={fmt}
          currency={currency}
          ce={profile(fmt).collectorsEdition ? ce : null}
        >
          <div className="min-w-0 space-y-10">
            <Section id="fits-h" title={<>{fits.length} {fits.length === 1 ? "archetype" : "archetypes"} for {budgetText}</>}>
              <p className="mt-1 text-[14px] text-muted">
                {monthRangeLabel(f.from, f.to)}; archetypes with at least {MIN_LISTS} priced lists whose median list fits, most played first. Bar: the middle 80%
                of lists; tick: median; {budget === null ? `scale cut at ${money(ANY_SCALE, currency)}.` : `dashed line: ${budgetText}.`}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <MyCardsButton size="xs" />
                <FinishSort className="" />
              </div>
              {fits.length === 0 ? (
                <p className="mt-4 text-[15px] text-ink-2">
                  No archetype&apos;s median list fits this budget.{" "}
                  {placed.length
                    ? `${placed.length} ${placed.length === 1 ? "has" : "have"} cheap lists that placed, below.`
                    : `Nor do ${MIN_PLACED_UNDER} of any archetype's top-8 lists. Try a higher one, or see the cheapest lists that made a top 8${cheapFinishes.length ? `, from ${money(cheapFinishes[0].cheapest, currency)}` : ""}.`}
                </p>
              ) : (
                <BudgetRows rows={fits} {...rowProps} />
              )}
            </Section>

            {placed.length > 0 && budget !== null && (
              <Section id="placed-h" title={<>Over {budgetText} at the median, but cheap lists placed</>} size="md">
                <p className="mt-1 text-[14px] text-muted">
                  {placed.length} {placed.length === 1 ? "archetype" : "archetypes"} whose typical list costs more, with {MIN_PLACED_UNDER}+ fully priced lists for{" "}
                  {budgetText} or less that made a top 8 at {FINISH_PLAYERS}+ player events. Price: the cheapest of them.
                </p>
                <BudgetRows rows={placed} {...rowProps} />
              </Section>
            )}
          </div>
        </CollectionPrices>

        <aside aria-label="Cheapest lists and prices to watch" className="min-w-0 space-y-10">
          <Section id="cheap-h" title="Cheapest lists that made top 8" size="sm" className="scroll-mt-20">
            <p className="mt-1 text-[14px] text-muted">Any archetype, rogue decks included; events with {FINISH_PLAYERS}+ players; every card priced.</p>
            {cheapFinishes.length === 0 ? (
              <p className="py-2 text-[14px] text-muted">None for this budget.</p>
            ) : (
              <ul className="mt-2">
                {cheapFinishes.map((l) => {
                  const name = (l.aid !== null && nameOf.get(l.aid)) || "Unclassified";
                  return (
                    <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-b border-line py-2.5">
                      <span className="min-w-0">
                        <Link prefetch={false} className="link font-semibold" href={archetypePath(slugify(name), query)}>
                          {name}
                        </Link>{" "}
                        <span className="text-ink-2">
                          · {placeOf(l.rank_text, l.players, l.event)}
                        </span>
                      </span>
                      <DeckLink id={l.id} format={fmt} url={l.url} source={l.source} className="link num font-semibold">
                        {money(l.cheapest, currency)}
                      </DeckLink>
                      <span className="meta col-span-2 truncate" title={l.event ?? ""}>
                        {l.event}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {(watch.length > 0 || noHistoryYet) && (
            <Section id="watch-h" title="Prices to watch" size="sm">
              <p className="mt-1 text-[14px] text-muted">
                The cards behind these decks&apos; cost, cheapest printing:{" "}
                {currency === "usd"
                  ? `TCGplayer market price on ${dateLabel(snapshots!.latest)} vs ${snapshots!.before ? dateLabel(snapshots!.before) : "a month earlier"}.`
                  : "Cardmarket trend vs the 30-day average."}{" "}
                {watch.length > 0 ? "Bold: moved 3% or more." : ""}
              </p>
              {noHistoryYet && (
                <p className="py-2 text-[14px] text-muted">USD price history starts {dateLabel(snapshots!.first)}; trends appear after a month.</p>
              )}
              {watch.length > 0 && (
                <table className="data-table mt-3">
                  <caption className="sr-only">Price changes of the cards that drive cost</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="pr-2">
                        Card
                      </th>
                      <th scope="col" className="px-2 text-right">
                        Price
                      </th>
                      <th scope="col" className="pl-2 text-right">
                        {currency === "usd" ? "4 weeks" : "30 days"}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {watch.map((w) => (
                      <tr key={w.id}>
                        <th scope="row" className="py-2 pr-2 text-left font-normal">
                          <CardLink name={w.name} format={fmt} tone="link" />
                        </th>
                        <td className="num px-2 py-2 text-right whitespace-nowrap">{money(w.t!.price, currency)}</td>
                        <td className="py-2 pl-2 text-right">
                          <PriceChange change={w.change} big={0.03} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Section>
          )}
        </aside>
      </div>
    </div>
  );
}

/**
 * One group of archetypes on a shared strip scale: name, colours, share and range strip, priced by
 * the median list, or (fit by placed lists) by the cheapest top-8 list under the budget, the median
 * then said in the note. Phones show 3 before "Show all".
 */
function BudgetRows({
  rows,
  fmt,
  currency,
  query,
  budget,
  scale,
  zero,
}: {
  rows: (Row & { fit: BudgetFit })[];
  fmt: GameFormat;
  currency: Currency;
  query: string;
  budget: number | null;
  scale: number;
  zero: string;
}) {
  const budgetText = budget === null ? "" : money(budget, currency);
  return (
    <>
      <p className="meta mt-4 mb-1 flex justify-between text-[12px]" aria-hidden="true">
        <span>{zero}</span>
        {budget !== null && <span>{budgetText}</span>}
        <span>
          {money(scale, currency)}
          {budget === null ? "+" : ""}
        </span>
      </p>
      <PhoneShowAll total={rows.length}>
        <SortedRows
          items={rows.map((r) => {
            const byPlaced = r.fit.by === "placed" && r.fit.cheapestPlaced !== null;
            return { key: r.slug, node: (
              <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 border-b border-line py-3.5">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <ArchetypeSwatch name={r.name} />
                  <Link
                    prefetch={false}
                    className="font-serif text-[20px] leading-[1.2] font-semibold text-ink hover:underline hover:underline-offset-4"
                    href={archetypePath(r.slug, query)}
                  >
                    {r.name}
                  </Link>
                  <ColorPips colors={r.colors} size={16} />
                  <span className="meta num">{pct(r.share)} of decks</span>
                </span>
                <span className="num text-right font-serif text-[26px] leading-none font-semibold">
                  {byPlaced ? (
                    <>
                      <span className="sr-only">Cheapest top 8 under the budget: </span>
                      {money(r.fit.cheapestPlaced!, currency)}
                    </>
                  ) : (
                    money(r.median, currency)
                  )}
                </span>
                <RangeStrip
                  className="col-span-2 mt-1"
                  scale={scale}
                  lo={r.lo}
                  hi={r.hi}
                  median={r.median}
                  line={budget}
                  label={`Median ${money(r.median, currency)}; 80% of lists ${money(r.lo, currency)}–${money(r.hi, currency)}`}
                />
                <span className="meta num col-span-2 text-[12px]" aria-hidden="true">
                  {byPlaced ? `Median ${money(r.median, currency)} · ` : ""}80% of lists {money(r.lo, currency)}–{money(r.hi, currency)}
                </span>
                {byPlaced && (
                  <span className="col-span-2 text-[14px] font-semibold text-ink">
                    {r.fit.placedUnder} lists under {budgetText} made a top 8, from {money(r.fit.cheapestPlaced!, currency)}; most lists cost more.
                  </span>
                )}
                <span className="col-span-2 text-[14px] text-ink-2">
                  {r.driver && (
                    <>
                      Biggest cost:{" "}
                      <CardLink name={r.driver.name} format={fmt} tone="inherit" />
                      , {pct(r.driver.share, 0)} of a list near the median.{" "}
                    </>
                  )}
                  {r.finish && (
                    <>
                      Cheapest top 8:{" "}
                      <DeckLink id={r.finish.id} format={fmt} url={r.finish.url} source={r.finish.source} className="link num">
                        {money(r.finish.cheapest, currency)}
                      </DeckLink>{" "}
                      ({placeOf(r.finish.rank_text, r.finish.players, r.finish.event)}).
                    </>
                  )}
                </span>
                <RowFinish slug={r.slug} />
              </li>
            ) };
          })}
        />
      </PhoneShowAll>
    </>
  );
}
