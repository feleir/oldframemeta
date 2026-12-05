/**
 * Ban watch: the ban-list changes in the data and what each did (the card's play rate and the archetypes
 * it was part of, their share of the field and of the top 8s, the months before against the months
 * after), then for the range on screen the archetypes on top (share of the field, share of the top 8s,
 * the top-8 rate where standings are full) and the most played cards, each with its change. The model
 * is lib/ban-watch.ts (windows, hit archetypes, shares); this page loads and renders.
 */
import type { Metadata } from "next";
import Link from "next/link";
import CardLink from "@/components/CardLink";
import FilterBar from "@/components/FilterBar";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import ChangeChip, { ChangeKey } from "@/components/ui/ChangeChip";
import { Arrow } from "@/components/ui/Glyph";
import PageHeader from "@/components/ui/PageHeader";
import TableScroll from "@/components/ui/TableScroll";
import Section from "@/components/ui/Section";
import { aidKey } from "@/lib/aggregate";
import { banWindows, changeOf, hitArchetypes, onTop, playRate, tally, type OnTop } from "@/lib/ban-watch";
import { cardRateRows } from "@/lib/card-discovery";
import { intervalText, type Conversions } from "@/lib/conversion";
import { dateLabel, monthRangeLabel } from "@/lib/dates";
import { filtersQuery, type Filters, type SearchParams } from "@/lib/filters";
import { pct } from "@/lib/format";
import { formatLabel, type GameFormat } from "@/lib/formats";
import { comparisonRange, type Change } from "@/lib/meta-overview";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { rangeSoFar } from "@/lib/partial-month";
import { archetypePath } from "@/lib/routes";
import {
  archetypes,
  bans,
  cardArchetypeUse,
  conversionCounts,
  fieldCardRates,
  fieldCounts,
  type Archetype,
  type Ban,
} from "@/lib/queries";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} ban watch`,
    description: `${game} Magic: The Gathering ban-list changes and what they did to the meta, and the archetypes and cards on top now: share of the field, share of the top 8s and their trend.`,
  };
}

const TOP = 8;
const CARDS = 10;

interface BanStudy {
  ban: Ban;
  windows: { before: [string, string]; after: [string, string] } | null;
  card: { before: number | null; after: number | null; listsBefore: number; listsAfter: number; change: Change | null };
  hit: { arch: Archetype; played: number; field: Change; top8: Change }[];
}

/** Everything one ban-list change did, under the page's filters but the range. */
async function study(ban: Ban, f: Filters, first: string, last: string, archById: Map<string, Archetype>): Promise<BanStudy> {
  const windows = banWindows(ban.date, first, last);
  if (!windows || !ban.oracle_id) return { ban, windows, card: { before: null, after: null, listsBefore: 0, listsAfter: 0, change: null }, hit: [] };
  const { before, after } = windows;
  const [useB, useA, fB, fA, tB, tA] = await Promise.all([
    cardArchetypeUse(ban.oracle_id, { ...f, from: before[0], to: before[1] }),
    cardArchetypeUse(ban.oracle_id, { ...f, from: after[0], to: after[1] }),
    fieldCounts(f, before[0], before[1]),
    fieldCounts(f, after[0], after[1]),
    fieldCounts({ ...f, top8: true }, before[0], before[1]),
    fieldCounts({ ...f, top8: true }, after[0], after[1]),
  ]);
  const rb = playRate(useB);
  const ra = playRate(useA);
  const card = {
    before: rb.rate,
    after: ra.rate,
    listsBefore: rb.lists,
    listsAfter: ra.lists,
    change:
      rb.lists && ra.lists
        ? changeOf("c", { by: new Map([["c", rb.playing]]), total: rb.lists }, { by: new Map([["c", ra.playing]]), total: ra.lists })
        : null,
  };
  const [FB, FA, TB, TA] = [tally(fB), tally(fA), tally(tB), tally(tA)];
  const hit = hitArchetypes(useB)
    .map((h) => ({ h, arch: archById.get(aidKey(h.aid)) }))
    .filter((x): x is { h: (typeof x)["h"]; arch: Archetype } => !!x.arch)
    .map(({ h, arch }) => ({ arch, played: h.share, field: changeOf(aidKey(h.aid), FB, FA), top8: changeOf(aidKey(h.aid), TB, TA) }));
  return { ban, windows, card, hit };
}

export default async function BansPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, first, last, partial, allMonths, format: fmt } = await pageFilters(sp);
  const query = filtersQuery(f);
  const game = formatLabel(fmt);
  const archs = await archetypes();
  const archById = new Map(archs.map((a) => [aidKey(a.id), a]));
  const banList = await bans();
  const prev = comparisonRange(f.from, f.to, first);
  const rangeLabel = rangeSoFar(monthRangeLabel(f.from, f.to), f.from, f.to, partial);
  const prevLabel = prev ? monthRangeLabel(prev[0], prev[1]) : null;

  const [studies, field, top8, prevField, prevTop8, conv, rates, prevRates] = await Promise.all([
    Promise.all([...banList].reverse().map((b) => study(b, f, first, last, archById))),
    fieldCounts(f, f.from, f.to),
    fieldCounts({ ...f, top8: true }, f.from, f.to),
    prev ? fieldCounts(f, prev[0], prev[1]) : Promise.resolve([]),
    prev ? fieldCounts({ ...f, top8: true }, prev[0], prev[1]) : Promise.resolve([]),
    conversionCounts(f),
    fieldCardRates(f, f.from, f.to),
    prev ? fieldCardRates(f, prev[0], prev[1]) : Promise.resolve(null),
  ]);
  const top = onTop(field, top8, prevField, prevTop8, TOP);
  const finishes = tally(top8).total;
  const decks = tally(field).total;
  const cards = cardRateRows(rates, prevRates).slice(0, CARDS);

  return (
    <div className="space-y-10">
      <FilterBar path="/bans" filters={f} months={allMonths} />
      <div>
        <PageHeader kicker={<>Ban watch · {game}</>} title="Ban watch">
          The ban-list changes in our data and what they did to the field, and what is on top now: share of all reported decks
          beside share of the top-8 finishes (the &ldquo;winners&apos; metagame&rdquo; ban announcements look at).{" "}
          <Link prefetch={false} className="link" href="/methodology#bans">
            How it is measured
          </Link>
        </PageHeader>
      </div>

      <Section
        id="changes-h"
        title="Ban-list changes"
        note={
          banList.length ? (
            <>
              Each change against the same number of whole months before and after its announcement (the month of the announcement mixes both and
              is left out), with the filters above but the range. Archetypes listed are those that played the card in half or more of their lists
              before.
            </>
          ) : undefined
        }
      >
        {banList.length === 0 ? (
          <p className="mt-2 max-w-[70ch] text-[15px] text-ink-2">
            {fmt === "oldschool"
              ? "No ban-list changes are recorded for Old School: each rule set keeps its own banned and restricted lists (card pages show them under Rule sets)."
              : "No ban-list changes are recorded yet."}
          </p>
        ) : (
          <div className="mt-4 space-y-8">
            {studies.map((s) => (
              <BanBlock key={`${s.ban.card}-${s.ban.date}`} s={s} fmt={fmt} query={query} />
            ))}
          </div>
        )}
      </Section>

      <Section
        id="top-h"
        title="On top now"
        note={
          <>
            {rangeLabel}: the {TOP} archetypes with the most decks ({decks.toLocaleString("en")} decks, {finishes.toLocaleString("en")} top-8
            finishes; MTGO league 5-0 lists are decks but not finishes){prevLabel ? `, change vs ${prevLabel}` : ""}. A share of the top 8s
            above the share of the field can just mean the archetype is played at events that publish only their top 8; the top-8 rate,
            read at the {conv.events} events with full standings, says how often its entries made the cut.
          </>
        }
      >
        <OnTopTable rows={top} archById={archById} conv={conv} query={query} hasPrev={!!prev} />
      </Section>

      <Section
        id="cards-h"
        title="Most played cards"
        note={
          <>
            Share of the {rates.lists.toLocaleString("en")} card lists in {rangeLabel} playing each card (main deck or sideboard; basic lands left
            out){prevLabel ? `, change vs ${prevLabel}` : ""}.
          </>
        }
      >
        <TableScroll label="Most played cards and their change, scrolls sideways" className="mt-3">
          <table className="data-table text-[14px]">
            <caption className="sr-only">The most played cards and their change</caption>
            <thead>
              <tr>
                <th scope="col" className="pr-2">
                  Card
                </th>
                <th scope="col" className="px-2 text-right">
                  Lists
                </th>
                {prevRates && (
                  <th scope="col" className="pl-2 text-right">
                    ±pts
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {cards.map((c) => (
                <tr key={c.oracle_id}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-semibold">
                    <CardLink name={c.name} format={fmt} query={query} image={c.image_normal} />
                  </th>
                  <td className="num px-2 py-1.5 text-right">{pct(c.rate)}</td>
                  {prevRates && (
                    <td className="py-1.5 pl-2 text-right whitespace-nowrap">
                      {c.prevRate !== null ? <ChangeChip delta={c.rate - c.prevRate} unit="pts" significant={c.significant} /> : <span className="meta">new</span>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        <p className="mt-2 text-[13px] text-muted">
          <ChangeKey />{" "}
          <Link prefetch={false} className="link" href={`/cards?${query}`}>
            All cards <Arrow />
          </Link>
        </p>
      </Section>
    </div>
  );
}

function BanBlock({ s, fmt, query }: { s: BanStudy; fmt: GameFormat; query: string }) {
  const { ban, windows, card, hit } = s;
  const b = windows ? monthRangeLabel(...windows.before) : null;
  const a = windows ? monthRangeLabel(...windows.after) : null;
  return (
    <article className="panel-thin pt-3">
      <h3 className="text-[20px] leading-tight">
        <CardLink name={ban.card} format={fmt} query={query} tone="inherit" /> {ban.change}{" "}
        <span className="meta font-normal whitespace-nowrap">{dateLabel(ban.date)}</span>
      </h3>
      {ban.source && (
        <p className="meta mt-0.5">
          <a className="link" href={ban.source} rel="noopener">
            Announcement <Arrow dir="out" />
          </a>
        </p>
      )}
      {!windows ? (
        <p className="mt-2 text-[15px] text-ink-2">Our data does not have a whole month on both sides of this change.</p>
      ) : (
        <>
          <p className="mt-2 max-w-[75ch] text-[15px] text-ink-2">
            {ban.card} was in <b className="num">{pct(card.before)}</b> of card lists in {b}
            <span className="num text-muted"> ({card.listsBefore.toLocaleString("en")} lists)</span> and{" "}
            <b className="num">{pct(card.after)}</b> in {a}
            <span className="num text-muted"> ({card.listsAfter.toLocaleString("en")})</span>
            {card.change && (
              <>
                {" "}
                <ChangeChip delta={card.change.b - card.change.a} significant={card.change.significant} />
              </>
            )}
            .
          </p>
          {hit.length > 0 && (
            <TableScroll label={`Archetypes playing ${ban.card}, scrolls sideways`} className="mt-3">
              <table className="data-table text-[14px]">
                <caption className="sr-only">
                  Archetypes playing {ban.card}: share of the field and of the top 8s, {b} and {a}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="pr-2">
                      Archetype
                    </th>
                    <th scope="col" className="px-2 text-right" title={`Share of its lists playing ${ban.card} in ${b}`}>
                      Played it
                    </th>
                    <th scope="col" className="px-2 text-right">
                      Field
                    </th>
                    <th scope="col" className="pl-2 text-right">
                      Top 8s
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {hit.map((h) => (
                    <tr key={h.arch.slug}>
                      <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                        <span className="flex items-center gap-x-2">
                          <ArchetypeSwatch name={h.arch.name} />
                          <Link prefetch={false} className="link font-semibold" href={archetypePath(h.arch.slug, query)}>
                            {h.arch.name}
                          </Link>
                        </span>
                      </th>
                      <td className="num px-2 py-1.5 text-right">{pct(h.played, 0)}</td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap">
                        <BeforeAfter c={h.field} />
                      </td>
                      <td className="py-1.5 pl-2 text-right whitespace-nowrap">
                        <BeforeAfter c={h.top8} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1.5 text-[13px] text-muted">
                Field: share of all decks; Top 8s: share of top-8 finishes; {b} <Arrow /> {a}. <ChangeKey />
              </p>
            </TableScroll>
          )}
          <p className="mt-2 text-[14px]">
            <Link prefetch={false} className="link" href={`/trends?${query}&a=${windows.before.join("..")}&b=${windows.after.join("..")}#h-cmp`}>
              Every archetype, before and after <Arrow />
            </Link>
          </p>
        </>
      )}
    </article>
  );
}

function BeforeAfter({ c }: { c: Change }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="num text-muted">{pct(c.a)}</span>
      <Arrow />
      <span className="num">{pct(c.b)}</span>
      <ChangeChip delta={c.b - c.a} significant={c.significant} className="max-sm:hidden" />
    </span>
  );
}

function OnTopTable({ rows, archById, conv, query, hasPrev }: { rows: OnTop[]; archById: Map<string, Archetype>; conv: Conversions; query: string; hasPrev: boolean }) {
  const showConv = conv.events > 0 && conv.rate !== null;
  return (
    <div className="mt-3">
      <TableScroll label="Most played archetypes, scrolls sideways">
        <table className="data-table text-[14px]">
          <caption className="sr-only">The most played archetypes: share of the field, share of the top 8s and top-8 rate</caption>
          <thead>
            <tr>
              <th scope="col" className="pr-2">
                Archetype
              </th>
              <th scope="col" className="px-2 text-right">
                Field
              </th>
              <th scope="col" className="px-2 text-right">
                Top 8s
              </th>
              {showConv && (
                <th scope="col" className="hidden pl-2 text-right sm:table-cell" title="Share of entries that made the top 8, at events with full standings">
                  Top-8 rate
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const arch = archById.get(r.key);
              if (!arch) return null;
              const k = conv.by.get(r.key);
              return (
                <tr key={r.key}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                    <span className="flex items-center gap-x-2">
                      <ArchetypeSwatch name={arch.name} />
                      <Link prefetch={false} className="link font-semibold" href={archetypePath(arch.slug, query)}>
                        {arch.name}
                      </Link>
                    </span>
                  </th>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                    <ShareNow c={r.field} hasPrev={hasPrev} />
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                    <ShareNow c={r.top8} hasPrev={hasPrev} />
                  </td>
                  {showConv && (
                    <td className="num hidden py-1.5 pl-2 text-right whitespace-nowrap sm:table-cell">
                      {k && k.enough ? (
                        <span title={`${k.top8} of ${k.entries} entries`}>
                          {pct(k.rate, 0)} <span className="text-[12.5px] text-muted">{intervalText(k)}</span>
                        </span>
                      ) : (
                        <span className="text-[12.5px] text-muted">{k ? `n=${k.entries}` : "–"}</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      <p className="mt-1.5 text-[13px] text-muted">
        {hasPrev && (
          <>
            <ChangeKey />{" "}
          </>
        )}
        {showConv && `Top-8 rate (wider screens): the field's is ${pct(conv.rate, 0)}; beside each rate its 95% interval. `}
        <Link prefetch={false} className="link" href={`/archetypes?${query}&sort=top8`}>
          Every archetype&apos;s top-8 rate <Arrow />
        </Link>
      </p>
    </div>
  );
}

function ShareNow({ c, hasPrev }: { c: Change; hasPrev: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="num font-semibold">{pct(c.b)}</span>
      {hasPrev && (c.nA > 0 ? <ChangeChip delta={100 * (c.b - c.a)} significant={c.significant} unit="" className="text-[13px]" /> : <span className="meta">new</span>)}
    </span>
  );
}

