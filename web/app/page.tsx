/**
 * Home: what is winning right now (docs/design/REVIEW.md §4.6, revised for VALIDATION.md B1/B7).
 *
 * - Hero: the answer as a sentence generated from the data (`heroSentence` in lib/meta-overview.ts:
 *   leader, the deck on the rise, the floor and no-previous-range rules), a lead, Copy summary.
 * - Tablets and up: the top 3 as a podium with 12-month sparklines (components/home/Podium.tsx),
 *   then ranks 4–12; the pair of actions sits beside the sentence. Phones: no podium, the ranked
 *   table (ranks 1–12) starts right under the sentence, and the actions follow the table.
 * - Aside: rising and falling, the latest rogue top 8s. Last, one provenance line (phones) or a
 *   short paragraph, with every count for the selected range and filters (`rangePlaces`).
 * Budget on a 390×844 phone: 6+ ranked rows in the first screen and at most 4 screens in all; on a
 * 1280×900 desktop ranks 1–8 above the fold.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { priceMismatchNote } from "@/lib/rulesets";
import CarryLink from "@/components/site/CarryLink";
import { NAV_SECTIONS } from "@/components/site/nav";
import CopySummary from "@/components/CopySummary";
import FilterBar from "@/components/FilterBar";
import Podium, { type PodiumItem } from "@/components/home/Podium";
import RowList from "@/components/ui/RowList";
import RogueList from "@/components/RogueList";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import ChangeChip, { ChangeKey } from "@/components/ui/ChangeChip";
import ColorPips from "@/components/ui/ColorPips";
import { Arrow } from "@/components/ui/Glyph";
import Section from "@/components/ui/Section";
import { aidKey } from "@/lib/aggregate";
import { marketplace } from "@/lib/currency";
import { monthRangeLabel } from "@/lib/dates";
import { rangeSoFar } from "@/lib/partial-month";
import { addMonths, filtersQuery, monthLabel, monthsBetween, type SearchParams } from "@/lib/filters";
import { pct } from "@/lib/format";
import { formatLabel, printingNote, profile } from "@/lib/formats";
import {
  heroSentence,
  monthlyShares,
  moverLists,
  type Change,
  type RankedShare,
} from "@/lib/meta-overview";
import { currentCurrency, currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { metaPreview } from "@/lib/meta-preview-data";
import { money } from "@/lib/prices";
import { fieldCounts, rangePlaces, type Archetype } from "@/lib/queries";
import { rankedArchetypes } from "@/lib/ranked-archetypes";
import { DEFAULT_ROGUE_SIZE, rogueData } from "@/lib/rogue";
import { archetypePath } from "@/lib/routes";
import { shareImageMeta, SITE_URL } from "@/lib/site";
import { alt as OG_ALT } from "./opengraph-image";

export const dynamic = "force-dynamic";
export async function generateMetadata({ searchParams }: { searchParams: Promise<SearchParams> }): Promise<Metadata> {
  // A filtered link (a range, MTGO, a rule set…) previews as that view: lib/meta-preview.ts.
  const filtered = await metaPreview("/", await searchParams);
  if (filtered) return filtered;
  const fmt = await currentFormat();
  const game = formatLabel(fmt);
  return {
    // The root template does not apply to its own segment's page, so the brand is written here.
    title: { absolute: `${game} meta: what is winning now · Old Frame Meta` },
    description: `What is winning in ${game} Magic: The Gathering right now: the most played archetypes and their share of reported decks, who is rising and falling, and the latest rogue top 8s.`,
    // Same segment as app/opengraph-image.tsx: without this the file's URL (no format) would win.
    ...shareImageMeta("/opengraph-image", fmt, OG_ALT, await currentCurrency()),
  };
}

const SHOWN = 12;
const PODIUM = 3;
const SPARK_MONTHS = 12;
const ROGUE_SHOWN = 4;

interface Ranked extends RankedShare {
  arch: Archetype;
  colors: string | undefined;
  cost: number | null; // median list (Premodern, 5+ priced lists)
  decks: number;
}

/** The home page answers one question: what is winning right now. */
export default async function Home({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, first, partial, allMonths, format: fmt, currency, ce } = await pageFilters(sp);
  const prof = profile(fmt);
  const query = filtersQuery(f);
  // Sparkline window: the 12 months up to the range's end, or the whole range when longer.
  const back = addMonths(f.to, -(SPARK_MONTHS - 1));
  const sparkMonths = monthsBetween([f.from, back < first ? first : back].sort()[0], f.to);

  // Independent queries run together (cold starts are frequent on a machine that stops when idle).
  const [{ meta, prev, rows: ranked }, rogue, places, sparkCounts] = await Promise.all([
    rankedArchetypes(f, first, currency, prof.colorRule),
    rogueData(f, first, DEFAULT_ROGUE_SIZE),
    rangePlaces(f),
    fieldCounts(f, sparkMonths[0], f.to),
  ]);

  const rows: Ranked[] = ranked.map(({ arch, share, decks, change, extras: x }) => ({
    arch,
    name: arch.name,
    share,
    decks,
    change,
    colors: x?.colors,
    cost: x && x.lists >= 5 ? x.medianPrice : null,
  }));
  const shown = rows.slice(0, SHOWN);
  // The month the data was loaded in is named as still under way ("Sep–Nov 2026 (Nov so far)": lib/partial-month.ts).
  const rangeLabel = rangeSoFar(monthRangeLabel(f.from, f.to), f.from, f.to, partial);
  const prevLabel = prev ? monthRangeLabel(prev[0], prev[1]) : null;
  const hero = heroSentence({ total: meta.total, rows, prevLabel, dataStart: monthLabel(first) });
  // The headline's selection too (lib/meta-overview.ts moverLists): significant moves only.
  const { rising, falling, fewDecks, steady } = moverLists(rows);
  const maxShare = rows[0]?.share ?? 1;
  const href = (r: Ranked) => archetypePath(r.arch.slug, query);

  const pts = (c: Change | null | undefined) => {
    if (!c) return "";
    const v = (100 * (c.b - c.a)).toFixed(1);
    return ` (${Number(v) === 0 ? "±0.0" : Number(v) > 0 ? `+${v}` : `−${v.slice(1)}`})`;
  };
  const summaryText = [
    `${formatLabel(fmt)} meta, ${rangeLabel} (${meta.total.toLocaleString("en")} decks):`,
    ...rows.slice(0, 8).map((r, i) => `${i + 1}. ${r.name} ${pct(r.share)}${pts(r.change)}`),
    rising.length || falling.length
      ? `Rising: ${rising.map((m) => m.name).join(", ") || "none"} · Falling: ${falling.map((m) => m.name).join(", ") || "none"}`
      : "",
    `${SITE_URL}/?${query}`,
  ]
    .filter(Boolean)
    .join("\n");

  const spark = monthlyShares(
    sparkCounts,
    sparkMonths,
    rows.slice(0, PODIUM).map((r) => aidKey(r.arch.id)),
  );
  const podium: PodiumItem[] = rows.slice(0, PODIUM).map((r) => ({
    name: r.name,
    href: href(r),
    colors: r.colors,
    macro: r.arch.macro,
    share: r.share,
    change: r.change ?? undefined,
    detail: r.cost !== null ? `median list ${money(r.cost, currency)}` : `${r.decks.toLocaleString("en")} decks`,
    monthly: spark.get(aidKey(r.arch.id)) ?? [],
  }));
  // The big figure and the line cover different periods: the caption names both.
  const sparkLabel = monthRangeLabel(sparkMonths[0], sparkMonths[sparkMonths.length - 1]);
  const podiumCaption = `Figure: ${rangeLabel}${prevLabel ? `, change since ${prevLabel}` : ""}. Line: share by month, ${sparkLabel}, one scale for all three${
    sparkMonths.length > meta.months.length ? "; shaded: the selected range" : ""
  }.`;

  // Provenance, for this range and these filters only (the countries of located events).
  // Unlocated events are not counted as countries, so the figure is a floor unless every event has one.
  const sources = prof.sources;
  const allLocated = places.located === places.inPerson;
  const countries = f.country ?? (places.countries === 1 ? "1 country" : `${places.countries} countries`);
  const online = places.online ? " and online" : "";
  const where = places.countries
    ? `, played at events in ${allLocated ? "" : "at least "}${countries}${online}`
    : places.online && !places.inPerson
      ? ", all played online"
      : "";
  const phoneWhere = places.countries
    ? `From ${allLocated ? countries : `${places.countries}+ countries`}${online}`
    : places.online && !places.inPerson
      ? "Online events only"
      : `Sources: ${sources.replace(" and ", ", ")}`;

  const actions = (
    <div className="flex flex-wrap gap-2.5">
      {prof.budget ? (
        <Link prefetch={false} className="btn btn-primary" href={`/budget?${query}`}>
          Find a deck for my budget <Arrow />
        </Link>
      ) : prof.xpoints ? (
        <Link prefetch={false} className="btn btn-primary" href="/xpoints">
          Where X-point decks spend points <Arrow />
        </Link>
      ) : null}
      <Link prefetch={false} className="link self-center text-[14px]" href="/guide">
        New here? Start here
      </Link>
    </div>
  );

  return (
    <div>
      <FilterBar path="/" filters={f} months={allMonths} />

      <section aria-labelledby="hero-h" className="grid items-end gap-x-12 gap-y-5 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
        <div>
          {/* Phones: Copy summary sits under the table, so the ranks start right under the sentence. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:min-h-9">
            <p className="kicker">
              What is winning now · <span className="num">{rangeLabel}</span>
            </p>
            {meta.total > 0 && (
              <div className="hidden sm:block">
                <CopySummary text={summaryText} />
              </div>
            )}
          </div>
          <h1 id="hero-h" className="mt-1 text-[25px] leading-[1.16] text-balance min-[400px]:text-[27px] md:text-[34px] lg:text-[36px]">
            {hero.headline}
          </h1>
          <p className="mt-2 max-w-[64ch] text-[15px] text-ink-2 md:text-[16px]">{hero.lead}</p>
        </div>
        <div className="hidden md:block lg:pb-1">
          <p className="mb-3 max-w-[46ch] text-[14.5px] text-ink-2">
            Old Frame Meta tracks which decks win in Premodern and Old School Magic, how their lists change month by month, and what they cost.
          </p>
          {actions}
        </div>
      </section>

      {meta.total > 0 && rows.length > 0 && (
        <>
          <div className="mt-6 md:mt-4">
            <Podium items={podium} months={sparkMonths} range={[f.from, f.to]} caption={podiumCaption} />
          </div>

          <div className="mt-5 grid items-start gap-x-12 gap-y-9 md:mt-5 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
            <section aria-labelledby="ranked-h">
              <h2 id="ranked-h" className="sr-only">
                Archetypes by share of decks
              </h2>
              <table className="w-full border-t-2 border-rule text-[15px] md:border-t-0">
                <caption className="sr-only">
                  <span className="md:hidden">
                    The {shown.length} most played archetypes, {rangeLabel}
                  </span>
                  <span className="hidden md:inline">
                    Archetypes ranked {PODIUM + 1} to {shown.length} by share of decks, {rangeLabel}
                  </span>
                </caption>
                <thead className="text-left">
                  <tr className="micro border-b border-ink">
                    <th scope="col" className="hidden w-8 py-2 pr-1 text-right font-medium sm:table-cell">
                      #
                    </th>
                    <th scope="col" className="py-2 pr-2 pl-0 font-medium sm:pl-3">
                      Archetype
                    </th>
                    <th scope="col" className="w-px px-2 py-2 text-right font-medium">
                      Share
                    </th>
                    {prev && (
                      <th scope="col" className="w-px px-2 py-2 text-right font-medium whitespace-nowrap">
                        <span className="hidden sm:inline">vs {prevLabel}</span>
                        <span className="sm:hidden">±pts</span>
                      </th>
                    )}
                    <th scope="col" className="w-px py-2 pl-2 text-right font-medium" title={`Median list at each card's cheapest ${marketplace(currency)} ${printingNote(fmt, ce)}`}>
                      Cost
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={r.arch.slug} className={`border-b border-line ${i < PODIUM ? "md:hidden" : ""}`}>
                      <td className="num hidden py-2 pr-1 md:py-1.5 text-right align-top text-muted sm:table-cell">{i + 1}</td>
                      <td className="max-w-0 py-2 pr-2 md:py-1.5 pl-0 sm:pl-3">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <ArchetypeSwatch name={r.name} />
                          <Link prefetch={false} className="link min-w-0 font-semibold" href={href(r)}>
                            {r.name}
                          </Link>
                          <ColorPips colors={r.colors} size={15} />
                        </div>
                        <div className="mt-1 h-1 bg-sunken" aria-hidden="true">
                          <div className="h-1 bg-ink-2/45" style={{ width: `${(100 * r.share) / maxShare}%` }} />
                        </div>
                      </td>
                      <td className="num px-2 py-2 text-right font-semibold whitespace-nowrap">{pct(r.share)}</td>
                      {prev && (
                        <td className="px-2 py-2 text-right text-[14px] whitespace-nowrap">
                          {r.change ? (
                            <>
                              <span className="hidden sm:inline">
                                <ChangeChip delta={r.change.b - r.change.a} significant={r.change.significant} />
                              </span>
                              <span className="sm:hidden">
                                <ChangeChip delta={100 * (r.change.b - r.change.a)} unit="" significant={r.change.significant} />
                              </span>
                            </>
                          ) : (
                            <span className="text-[13px] text-muted">new</span>
                          )}
                        </td>
                      )}
                      <td className="num py-2 pl-2 text-right whitespace-nowrap">
                        {r.cost !== null ? money(r.cost, currency) : <span className="text-muted">–</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {priceMismatchNote(f.rules) && <p className="mt-2 text-[13px] text-muted">{priceMismatchNote(f.rules)}</p>}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                <Link prefetch={false} className="link text-[14px]" href={`/archetypes?${query}`}>
                  All {rows.length} archetypes <Arrow />
                </Link>
                <div className="sm:hidden">
                  <CopySummary text={summaryText} />
                </div>
                <p className="w-full text-[13px] text-muted sm:w-auto">
                  {prev && (
                    <>
                      <ChangeKey />{" "}
                    </>
                  )}
                  {`Cost: median list, ${marketplace(currency)}.`}
                </p>
              </div>
              {/* The Meta section's other pages: the home page has no tab row (components/site/SectionTabs.tsx), so the
                  ranked table keeps its first screen; they are linked here instead. */}
              <nav aria-label="More on the meta" className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[14px]">
                <span className="text-muted">More on the meta:</span>
                {NAV_SECTIONS[fmt][0].tabs.slice(1).map((t) => (
                  <CarryLink key={t.href} className="link" href={t.href} format={fmt} carry={t.carry !== false}>
                    {t.label}
                  </CarryLink>
                ))}
              </nav>
              <div className="mt-6 md:hidden">{actions}</div>
            </section>

            <aside aria-label="Moves and rogue finishes" className="grid items-start gap-x-10 gap-y-9 md:grid-cols-2 lg:grid-cols-1">
              {prev && (
                <Section
                  id="moves-h"
                  title="Rising and falling"
                  aside={
                    <p className="meta">
                      {prevLabel} <Arrow /> {rangeLabel}
                    </p>
                  }
                  size="sm"
                  headClassName="flex flex-wrap items-baseline justify-between gap-x-3"
                >
                  {rising.length || falling.length ? (
                    <>
                      <MoveList title={fewDecks ? "Rising, on few decks" : "Rising"} moves={rising} query={query} />
                      <MoveList title="Falling" moves={falling} query={query} />
                    </>
                  ) : (
                    <>
                      <p className="mt-3 text-[14px] text-ink-2">No archetype moved beyond normal variation.</p>
                      {steady.length > 0 && <MoveList title="Within normal variation" moves={steady} query={query} />}
                    </>
                  )}
                  <p className="mt-2 text-[14px]">
                    <Link prefetch={false} className="link" href={`/trends?${query}`}>
                      More over time <Arrow />
                    </Link>
                  </p>
                </Section>
              )}
              <Section id="rogue-h" title="Rogue decks in the top 8" size="sm">
                <p className="text-[13.5px] text-muted">Latest finishes at {DEFAULT_ROGUE_SIZE}+ player events by archetypes under 1% of the field.</p>
                {rogue.finishes.length ? (
                  <RogueList finishes={rogue.finishes.slice(0, ROGUE_SHOWN)} query={query} currency={currency} format={fmt} />
                ) : (
                  <p className="py-2 text-[14px] text-muted">None in this range.</p>
                )}
                <p className="pt-1 text-[14px]">
                  <Link prefetch={false} className="link" href={`/rogue?${query}`}>
                    All {rogue.finishes.length} rogue finishes <Arrow />
                  </Link>
                </p>
              </Section>
            </aside>
          </div>
        </>
      )}

      {meta.total > 0 && (
        <section aria-labelledby="prov-h" className="panel-thin mt-9 pt-3">
          <h2 id="prov-h" className="sr-only">
            Where these numbers come from
          </h2>
          <p className="meta md:hidden">
            {phoneWhere} ·{" "}
            <Link prefetch={false} className="link" href="/methodology">
              Methodology
            </Link>
          </p>
          <p className="hidden max-w-[110ch] text-[14px] text-ink-2 md:block">
            <span className="micro mr-2">Where these numbers come from</span>
            {meta.total.toLocaleString("en")} decks from {sources}, {rangeLabel}
            {where}. Sources publish placings, not match results, so a share describes what does well at
            events{prof.coverage}. A change is marked only when a two-proportion test puts it beyond normal
            variation.{" "}
            <Link prefetch={false} className="link" href="/methodology">
              How these numbers work
            </Link>
            {prof.regions && (
              <>
                {" · "}
                <Link prefetch={false} className="link" href={`/regions?${query}`}>
                  Metas by region
                </Link>
              </>
            )}
          </p>
        </section>
      )}
      {meta.total === 0 && <div className="mt-6">{actions}</div>}
    </div>
  );
}

function MoveList({ title, moves, query }: { title: string; moves: (Ranked & { change: Change })[]; query: string }) {
  return (
    <div className="mt-3">
      <h3 className="micro">{title}</h3>
      <RowList
        items={moves}
        rowKey={(r) => r.arch.slug}
        empty="None beyond normal variation."
        rowClassName="items-baseline gap-2 py-1.5 text-ui last:border-b-0"
        left={(r) => (
          <span className="min-w-0">
            <Link prefetch={false} className="link font-semibold" href={archetypePath(r.arch.slug, query)}>
              {r.name}
            </Link>{" "}
            <span className="meta num whitespace-nowrap">
              {pct(r.change.a)} <Arrow /> {pct(r.change.b)}
            </span>
          </span>
        )}
        right={(r) => <ChangeChip delta={r.change.b - r.change.a} significant={r.change.significant} />}
      />
    </div>
  );
}
