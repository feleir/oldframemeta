import type { Metadata } from "next";
import Link from "next/link";
import { priceMismatchNote } from "@/lib/rulesets";
import CardsFilter, { NoCardMatches } from "@/components/CardsFilter";
import FilterBar from "@/components/FilterBar";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import ChangeChip from "@/components/ui/ChangeChip";
import AutoSubmitForm from "@/components/ui/AutoSubmitForm";
import InfoTooltip from "@/components/ui/InfoTooltip";
import ColorPips from "@/components/ui/ColorPips";
import Segmented from "@/components/ui/Segmented";
import TableFilter from "@/components/ui/TableFilter";
import PageHeader from "@/components/ui/PageHeader";
import TableScroll from "@/components/ui/TableScroll";
import { aidKey, type MetaRow } from "@/lib/aggregate";
import { monthRangeLabel } from "@/lib/dates";
import { filtersQuery, type SearchParams } from "@/lib/filters";
import { pct } from "@/lib/format";
import type { ArchetypeExtras, Change } from "@/lib/meta-overview";
import { money } from "@/lib/prices";
import { archetypeRecords, conversionCounts, fieldListIds, playedCardNames } from "@/lib/queries";
import { rankedArchetypes } from "@/lib/ranked-archetypes";
import { intervalText, type Conversion } from "@/lib/conversion";
import { MIN_MATCHES, ratePct, rateRange, winRate, type WinRate } from "@/lib/winrate";
import TopDeckCredit from "@/components/ui/TopDeckCredit";
import type { CardFilterSpec } from "@/lib/card-filter";
import { cardFilterQuery, pageCardFilter } from "@/lib/card-filter-server";
import { marketplace } from "@/lib/currency";
import { formatLabel, printingNote, profile } from "@/lib/formats";
import { metaPreview } from "@/lib/meta-preview-data";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { archetypePath, withQuery } from "@/lib/routes";

export const dynamic = "force-dynamic";
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }): Promise<Metadata> {
  // A filtered link (a range, MTGO, a rule set, a card…) previews as that view: lib/meta-preview.ts.
  const filtered = await metaPreview("/archetypes", await searchParams);
  if (filtered) return filtered;
  const fmt = await currentFormat();
  return {
    title: `${formatLabel(fmt)} archetypes`,
    description: `Every ${formatLabel(fmt)} Magic: The Gathering archetype: share of reported decks, change, top-8 finishes, card lists and median list price.`,
  };
}

/** The share of the field under which a price sort puts an archetype after the others (too few decks to start from). */
const PRICE_SORT_MIN_SHARE = 0.01;

const SORTS = {
  share: "Share",
  change: "Change",
  top8: "Top 8",
  winrate: "Win rate",
  price: "Price",
  name: "Name",
} as const;
type Sort = keyof typeof SORTS;
const MACROS = ["aggro", "tempo", "midrange", "control", "combo", "other"];

interface Row {
  r: MetaRow;
  x: ArchetypeExtras | undefined;
  c: Change | undefined;
  k: Conversion | undefined; // top-8 rate at events with full standings
  w: WinRate | undefined; // match record in the range: MTGO Challenges and TopDeck.gg paper events (lib/winrate.ts)
  wm: WinRate | undefined; // the same, MTGO only (no platform filter: shown in the cell's title)
  wp: WinRate | undefined; // paper only
  rank: number;
}

export default async function ArchetypesIndex({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, first, last, allMonths, format: fmt, currency, ce } = await pageFilters(sp);
  const prof = profile(fmt);
  // Archetype types (macro) come with the site's classification (taxonomy/archetypes.csv is Premodern's).
  const typed = prof.classified;
  const sortParam = typeof sp.sort === "string" ? sp.sort : "share";
  const sort: Sort = sortParam in SORTS ? (sortParam as Sort) : "share";
  const grouped = sp.group === "type" && typed;
  // Cards (lib/card-filter.ts): archetypes whose lists play them, with the share that does.
  const cf = await pageCardFilter(sp);
  const card = cf.matcher.active;
  const keep: Record<string, string> = {};
  if (sort !== "share") keep.sort = sort;
  if (grouped) keep.group = "type";
  const query = filtersQuery(f);
  const cardHref = (spec: CardFilterSpec, range = f) => `/archetypes?${cardFilterQuery(range, keep, spec)}`;
  const self = (extra: Record<string, string | null>) => withQuery(cardHref(cf.spec), extra);

  // The ranked archetypes, top-8 rates, match records, card-box names, and (when card-filtered) list ids in parallel.
  const [{ meta, prev, rows: ranked }, conv, records, mtgoRecords, paperRecords, names, listIds] = await Promise.all([
    rankedArchetypes(f, first, currency, prof.colorRule),
    conversionCounts(f),
    archetypeRecords(f, f.from, f.to),
    f.platform === "all" ? archetypeRecords({ ...f, platform: "mtgo" }, f.from, f.to) : null,
    f.platform === "all" ? archetypeRecords({ ...f, platform: "paper" }, f.from, f.to) : null,
    playedCardNames(f, f.from, f.to),
    card ? fieldListIds(f) : null,
  ]);
  // Win rates: match records of MTGO Challenges (mtgo.com) and paper events on TopDeck.gg (lib/winrate.ts),
  // shown when the range has any; with no platform filter, each platform's apart in the cell's title.
  const rateMap = (m: Map<string, { wins: number; losses: number }> | null) => new Map([...(m ?? [])].map(([key, rec]) => [key, winRate(rec)]));
  const rates = rateMap(records);
  const mtgoRates = rateMap(mtgoRecords);
  const paperRates = rateMap(paperRecords);
  const paperMatches = f.platform !== "mtgo" && [...(f.platform === "paper" ? rates : paperRates).values()].some((w) => w.matches > 0);
  const hasRates = [...rates.values()].some((w) => w.matches > 0);
  const showConv = conv.events > 0 && conv.rate !== null;

  // Per archetype: its card lists in the range, and those matching the cards.
  let plays: Map<string, { lists: number; playing: number }> | null = null;
  if (listIds) {
    plays = new Map();
    for (const { aid, lid } of listIds) {
      const k = aidKey(aid);
      const p = plays.get(k) ?? { lists: 0, playing: 0 };
      p.lists++;
      if (cf.matcher.test(lid)) p.playing++;
      plays.set(k, p);
    }
  }
  const playRate = (r: Row) => {
    const p = plays?.get(aidKey(r.r.arch.id));
    return p && p.lists ? p.playing / p.lists : 0;
  };
  const all: Row[] = ranked
    .map(({ row: r, extras: x, change: c }, i) => ({
      r,
      x,
      c,
      k: conv.by.get(aidKey(r.arch.id)),
      w: rates.get(aidKey(r.arch.id)),
      wm: mtgoRates.get(aidKey(r.arch.id)),
      wp: paperRates.get(aidKey(r.arch.id)),
      rank: i + 1,
    }))
    .filter((row) => !plays || playRate(row) > 0);
  const sortKeys = (Object.keys(SORTS) as Sort[]).filter((s) => (s !== "top8" || showConv) && (s !== "winrate" || hasRates));
  // The page's other parameters, kept by the phone sort's form.
  const sortKeep = [...new URL(self({ sort: null }), "http://x").searchParams].filter(([k]) => k !== "sort");
  const priceTier = (row: Row) => (row.x?.medianPrice == null ? 2 : row.r.share < PRICE_SORT_MIN_SHARE ? 1 : 0);
  const cmp: Record<Sort, (a: Row, b: Row) => number> = {
    share: (a, b) => a.rank - b.rank,
    change: (a, b) => (b.c ? b.c.b - b.c.a : -1) - (a.c ? a.c.b - a.c.a : -1),
    // Cheapest first among the archetypes with a price and 1%+ of the field; then the smaller ones, then those
    // without enough priced lists (a newcomer reads the top of a price sort as "start here").
    price: (a, b) => priceTier(a) - priceTier(b) || (a.x?.medianPrice ?? Infinity) - (b.x?.medianPrice ?? Infinity) || a.rank - b.rank,
    name: (a, b) => a.r.arch.name.localeCompare(b.r.arch.name),
    // By the interval's low end (what the data supports at least), rates on too few entries last.
    top8: (a, b) => (b.k?.enough ? b.k.lo : -1) - (a.k?.enough ? a.k.lo : -1) || a.rank - b.rank,
    // Rates on MIN_MATCHES+ matches first, highest first; thin ones after, by share.
    winrate: (a, b) => Number(!!b.w?.enough) - Number(!!a.w?.enough) || (a.w?.enough && b.w?.enough ? b.w.p - a.w.p : 0) || a.rank - b.rank,
  };
  // With a card, archetypes playing it most come first unless another sort was picked.
  const sorted = [...all].sort(card && sort === "share" ? (a, b) => playRate(b) - playRate(a) || a.rank - b.rank : cmp[sort]);
  const groups: [string, Row[]][] = grouped
    ? MACROS.map((m) => [m, sorted.filter((x) => (x.r.arch.macro ?? "other") === m)] as [string, Row[]]).filter(([, rs]) => rs.length)
    : [["", sorted]];
  const unclassified = meta.rows.find((r) => r.arch.id === null);
  const cols = (card ? 7 : 6) + (showConv ? 1 : 0) + (hasRates ? 1 : 0);
  // Phones (under 640 px) show Archetype, Share, ±pts and Cost, plus Top 8 or Win rate only when the table is sorted
  // by it: with both rates the Cost column was cut off at 390 px ("€1,21").
  const convCell = sort === "top8" ? "" : "hidden sm:table-cell";
  const rateCell = sort === "winrate" ? "" : "hidden sm:table-cell"; // # and Type are hidden on phones; colSpan beyond the visible count is harmless

  return (
    <div>
      <FilterBar path="/archetypes" filters={f} months={allMonths} keep={keep} extra={cf.params} />
      <PageHeader kicker={<>Archetypes · {formatLabel(fmt)}</>} title="Archetypes">
        {all.length} archetypes {card ? `have lists ${cf.text}` : "with decks"} in {monthRangeLabel(f.from, f.to)}
        {prev ? `, change vs ${monthRangeLabel(prev[0], prev[1])}` : ""}. Share = share of reported decks.{" "}
        <Link prefetch={false} className="link" href="/methodology">
          Definitions
        </Link>{" "}
        ·{" "}
        <Link prefetch={false} className="link" href="/guide#types">
          What the types mean
        </Link>{" "}
        {prof.matchups && (
          <>
            {" "}
            ·{" "}
            <Link prefetch={false} className="link" href={query ? `/matchups?${query}` : "/matchups"}>
              Matchups
            </Link>
          </>
        )}
        {card && (
          <>
            {" "}
            ·{" "}
            <Link prefetch={false} className="link" href={`/decks?${cardFilterQuery(f, {}, cf.spec)}`}>
              Every list one by one
            </Link>
          </>
        )}
      </PageHeader>


      <div className="mt-5 mb-4 space-y-3">
        <div>
          <CardsFilter
            action="/archetypes"
            spec={cf.spec}
            cards={cf.cards}
            hidden={Object.fromEntries(new URLSearchParams(cardFilterQuery(f, keep, { ...cf.spec, terms: [] })))}
            names={names}
            href={cardHref}
            example={prof.exampleCard}
            note={`The column shows the share of each archetype's card lists that ${cf.spec.match === "any" ? "play any of the cards" : "match"}${
              cf.spec.board ? ` (${cf.spec.board === "main" ? "main deck" : "sideboard"})` : " (main deck or sideboard)"
            }, then how many; the archetype opens on those lists.`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <TableFilter tableId="arch-table" label="Filter archetypes by name" />
          {/* Phones: the sorts as a select (six buttons were wider than the screen and hid the last ones). */}
          <AutoSubmitForm action="/archetypes" className="flex items-center gap-2 sm:hidden">
            {sortKeep.map(([k, v], i) => (
              <input key={`${k}${i}`} type="hidden" name={k} value={v} />
            ))}
            <label className="flex items-center gap-2">
              <span className="micro">Sort</span>
              <select name="sort" defaultValue={sort === "share" ? "" : sort} className="select min-h-10">
                {sortKeys.map((s) => (
                  <option key={s} value={s === "share" ? "" : s}>
                    {SORTS[s]}
                  </option>
                ))}
              </select>
            </label>
            <noscript>
              <button type="submit" className="btn min-h-10 px-3 text-[14px]">
                Sort
              </button>
            </noscript>
          </AutoSubmitForm>
          <span className="flex max-w-full min-w-0 items-center gap-2 overflow-x-auto max-sm:hidden">
            <span aria-hidden="true" className="micro max-[379px]:hidden">
              Sort
            </span>
            <Segmented
              label="Sort by"
              options={sortKeys.map((s) => ({
                  label: SORTS[s],
                  href: self({ sort: s === "share" ? null : s }),
                  active: sort === s,
                }))}
            />
          </span>
          {typed && (
            <Segmented
              label="Grouping"
              options={[
                {
                  label: "One list",
                  href: self({ group: null }),
                  active: !grouped,
                },
                {
                  label: "By type",
                  href: self({ group: "type" }),
                  active: grouped,
                },
              ]}
            />
          )}
        </div>
      </div>

      <TableScroll label="Archetypes, scrolls sideways" className="relative">
        <table id="arch-table" className="data-table">
          <caption className="sr-only">
            Archetypes, sorted by {SORTS[sort].toLowerCase()}
            {grouped ? ", grouped by type" : ""}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="hidden w-10 pr-3 text-right sm:table-cell">
                #
              </th>
              <th scope="col" className="pr-2">
                Archetype
              </th>
              {typed && (
                <th scope="col" className="hidden px-3 sm:table-cell">
                  Type
                </th>
              )}
              <th scope="col" className="px-2 text-right">
                Share
              </th>
              {card && (
                <th scope="col" className="px-2 text-right" title={`Share of the archetype's lists ${cf.text}`}>
                  {cf.spec.terms.length > 1 ? (cf.spec.match === "any" ? "Plays any" : "Plays them") : "Plays it"}
                </th>
              )}
              <th scope="col" className="px-2 text-right">
                ±pts
              </th>
              {showConv && (
                <th scope="col" className={`px-2 text-right ${convCell}`}>
                  <span className="inline-flex items-center gap-0.5">
                    Top-8 rate
                    <InfoTooltip label="About the top-8 rate">Share of entries that made the top 8, at events with full standings.</InfoTooltip>
                  </span>
                </th>
              )}
              {hasRates && (
                <th scope="col" className={`px-2 text-right ${rateCell}`}>
                  <span className="inline-flex items-center gap-0.5">
                    Win rate
                    <InfoTooltip label="About the win rate">
                      MTGO Challenges and paper events with every record (TopDeck.gg): match wins ÷ matches, with the 95% interval and the matches behind it.
                      Greyed in italics: under {MIN_MATCHES} matches, too few to read.
                    </InfoTooltip>
                  </span>
                </th>
              )}
              <th scope="col" className="pl-2 text-right">
                Cost
              </th>
            </tr>
          </thead>
          {groups.map(([g, rows]) => (
            <tbody key={g || "all"}>
              {g && (
                <tr>
                  <th colSpan={cols} scope="colgroup" className="pt-6 pb-1.5 text-left">
                    <span className="font-serif text-[19px] font-semibold capitalize">{g}</span>{" "}
                    <span className="meta">
                      · {rows.length} archetypes · {pct(rows.reduce((s, x) => s + x.r.share, 0))} of decks
                    </span>
                  </th>
                </tr>
              )}
              {rows.map(({ r, x, c, k, w, wm, wp, rank }) => (
                <tr key={r.arch.slug} data-name={r.arch.name}>
                  <td className="num hidden py-2 pr-3 text-right text-muted sm:table-cell">{rank}</td>
                  <th scope="row" className="py-2 pr-2 text-left font-normal">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <ArchetypeSwatch name={r.arch.name} />
                      <Link
                        prefetch={false}
                        href={
                          card
                            ? `${archetypePath(r.arch.slug, cardFilterQuery(f, {}, cf.spec))}#results`
                            : archetypePath(r.arch.slug, query)
                        }
                        className="font-semibold text-ink hover:underline hover:underline-offset-[3px]"
                      >
                        {r.arch.name}
                      </Link>
                      <ColorPips colors={x?.colors} size={15} />
                    </span>
                  </th>
                  {typed && <td className="hidden px-3 py-2 text-[13.5px] text-muted capitalize sm:table-cell">{r.arch.macro ?? ""}</td>}
                  <td className="num px-2 py-2 text-right font-semibold whitespace-nowrap">{pct(r.share)}</td>
                  {card && (
                    <td className="num px-2 py-2 text-right whitespace-nowrap">
                      {pct(playRate({ r, x, c, k, w, wm, wp, rank }), 0)}{" "}
                      <span className="text-[12.5px] text-muted">
                        {plays?.get(aidKey(r.arch.id))?.playing}
                        <span className="sr-only"> of {plays?.get(aidKey(r.arch.id))?.lists} lists</span>
                      </span>
                    </td>
                  )}
                  <td className="px-2 py-2 text-right whitespace-nowrap">
                    {c && c.nA > 0 ? (
                      <ChangeChip delta={100 * (c.b - c.a)} unit="" significant={c.significant} />
                    ) : (
                      <span className="meta">new</span>
                    )}
                  </td>
                  {showConv && (
                    <td className={`num px-2 py-2 text-right whitespace-nowrap ${convCell}`}>
                      <ConvCell k={k} />
                    </td>
                  )}
                  {hasRates && (
                    <td className={`num px-2 py-2 text-right whitespace-nowrap ${rateCell}`}>
                      <RateCell w={w} mtgo={wm} paper={wp} />
                    </td>
                  )}
                  <td className="num py-2 pl-2 text-right whitespace-nowrap">
                    {x && x.lists >= 5 ? money(x.medianPrice, currency) : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </TableScroll>
      {card && all.length === 0 && (
        <div className="mt-4">
          <NoCardMatches
            spec={cf.spec}
            cards={cf.cards}
            href={cardHref}
            allTime={f.from > first || f.to < last ? cardHref(cf.spec, { ...f, from: first, to: last }) : null}
            what="No archetype has a list"
          />
        </div>
      )}
      <p className="mt-3 text-[13px] text-muted">
        {`Cost = median list at each card's cheapest ${marketplace(currency)} ${printingNote(fmt, ce)} (shown with 5+ priced lists). `}
        {sort === "price" ? `Sorted by cost: archetypes under ${PRICE_SORT_MIN_SHARE * 100}% of the field come after, those without a cost last. ` : ""}
        {priceMismatchNote(f.rules) ? `${priceMismatchNote(f.rules)} ` : ""}
        Archetypes under 1% of the field also appear on{" "}
        <Link prefetch={false} className="link" href={`/rogue?${query}`}>
          Rogue
        </Link>
        . {unclassified ? `${unclassified.decks} decks have no archetype: ` : ""}
        <Link prefetch={false} className="link" href={archetypePath("unclassified", query)}>
          unclassified decks
        </Link>
        .
      </p>
      {showConv && (
        <p className="mt-2 text-[13px] text-muted">
          Top 8 = share of an archetype&apos;s entries that made the top 8, at the {conv.events} events in this range with full standings
          (16+ players, 80%+ of decks recorded; MTGO leagues never count), with its 95% interval under it; the field&apos;s rate there is{" "}
          {pct(conv.rate, 0)}, and a rate in semibold is beyond it either way. Under 20 entries only the n shows.{" "}
          <Link prefetch={false} className="link" href="/methodology#conversion">
            How it works
          </Link>
          .
        </p>
      )}
      {hasRates && (
        <p className="mt-2 text-[13px] text-muted">
          Win rate = match wins ÷ matches (draws left out) in MTGO Challenges (mtgo.com) and paper events where every player&apos;s record is
          published (TopDeck.gg){f.platform === "all" ? ", both together; the Platform filter shows each apart, and so does a rate's tooltip" : ""}, with its
          95% interval and the number of matches under it (phones: the matches only, the interval is on the archetype page); greyed under{" "}
          {MIN_MATCHES} matches. Phones show Win rate, or Top 8 when the table is sorted by it.{" "}
          <Link prefetch={false} className="link" href="/methodology#winrates">
            How to read it
          </Link>
          .
          {paperMatches ? (
            <>
              {" "}
              Paper records: <TopDeckCredit inline />.
            </>
          ) : null}
        </p>
      )}
    </div>
  );
}

/** A win rate in the table: the figure, with its 95% interval and matches under it; greyed under MIN_MATCHES matches. */
function RateCell({ w, mtgo, paper }: { w: WinRate | undefined; mtgo?: WinRate; paper?: WinRate }) {
  if (!w || !w.matches) return <span className="text-muted">–</span>;
  const part = (label: string, r: WinRate | undefined) => (r && r.matches ? `${label} ${ratePct(r.p)} of ${r.matches}` : `${label}: none`);
  const split = mtgo || paper ? `; ${part("MTGO", mtgo)}, ${part("paper", paper)}` : "";
  const words = `${ratePct(w.p)} of ${w.matches} matches (95% interval ${rateRange(w)})${w.enough ? "" : `: under ${MIN_MATCHES} matches, too few to read`}${split}`;
  return (
    // Too few matches: muted and italic (not faded: an opacity took the text under 4.5:1), and said in words.
    <span title={words} className={w.enough ? undefined : "text-muted italic"}>
      <span className={w.enough && w.vs50 !== "even" ? "font-semibold" : undefined}>{ratePct(w.p)}</span>
      <span className="block text-[12px] leading-tight text-muted">
        <span className="max-sm:hidden">{rateRange(w, 0)} · </span>
        {w.matches}
        <span className="sr-only">
          {" "}
          matches{w.enough ? "" : ", too few to read"}
          {split}
        </span>
      </span>
    </span>
  );
}

/** A top-8 rate in the table: the figure with its 95% interval under it; greyed "n=7" under CONV_MIN_ENTRIES entries. */
function ConvCell({ k }: { k: Conversion | undefined }) {
  if (!k) return <span className="text-muted">–</span>;
  if (!k.enough)
    return (
      <span className="text-[12.5px] text-muted" title={`${k.top8} of ${k.entries} entries: too few to give a rate`}>
        n={k.entries}
        <span className="sr-only"> entries, too few to give a rate</span>
      </span>
    );
  return (
    <span title={`${k.top8} of ${k.entries} entries made the top 8; 95% interval ${intervalText(k)}`}>
      <span className={k.vsField === "within" ? "" : "font-semibold"}>{pct(k.rate, 0)}</span>
      <span className="block text-[12px] leading-tight text-muted">{intervalText(k)}</span>
    </span>
  );
}
