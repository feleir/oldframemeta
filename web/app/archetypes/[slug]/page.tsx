import type { Metadata } from "next";
import Link from "next/link";
import ArchetypeHeader, { ArchetypeEmpty } from "@/components/archetype/ArchetypeHeader";
import EvolutionView, { compactMonth, evolutionState, unitWord } from "@/components/archetype/EvolutionView";
import { CostPanel, WhatChanged } from "@/components/archetype/panels";
import Results from "@/components/archetype/Results";
import { archetypeLineColor } from "@/components/archetype/ui";
import ShareLineSvg from "@/components/charts/ShareLineSvg";
import BuildSteps from "@/components/archetype/BuildSteps";
import OwnedList, { FinishLine } from "@/components/collection/OwnedList";
import { packRows } from "@/lib/archetype-prices";
import RecentMoves from "@/components/archetype/RecentMoves";
import { cardKeyOf, type Board } from "@/lib/cards";
import { RECENT_WEEKS } from "@/lib/recent";
import DeckLink from "@/components/DeckLink";
import { buildOrder } from "@/lib/build-order";
import { banMarks } from "@/lib/bans";
import { monthRangeLabel } from "@/lib/dates";
import { describeArchetype } from "@/lib/describe";
import { storyPoints, type EvoRules } from "@/lib/evolution";
import { monthLabel, type SearchParams } from "@/lib/filters";
import { filterChips, rangePresets } from "@/lib/filter-chips";
import { formatLabel, profile } from "@/lib/formats";
import { pct, plural } from "@/lib/format";
import { periodOf, periodSpan, type Gran } from "@/lib/periods";
import { money } from "@/lib/prices";
import { archetypePath, buildPath, deckPath, withQuery } from "@/lib/routes";
import { deck, deckCards, hoserUse } from "@/lib/queries";
import { HOSERS, hateRows, hateTags } from "@/lib/hate";
import { cellPct } from "@/lib/matchups";
import FieldHate from "@/components/archetype/FieldHate";
import FoldHashOpener from "@/components/archetype/FoldHashOpener";
import Matchups from "@/components/archetype/Matchups";
import SectionNav, { type SectionLink } from "@/components/archetype/SectionNav";
import Section from "@/components/ui/Section";
import RowList from "@/components/ui/RowList";
import TableScroll from "@/components/ui/TableScroll";
import { shareImageMeta } from "@/lib/site";
import { loadArchetype } from "./_lib/load";
import { alt as OG_ALT } from "./opengraph-image";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<SearchParams>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const data = await loadArchetype(params, searchParams); // same redirect / 404 as the page
  const { arch, f, share } = data;
  const game = formatLabel(data.format);
  const about =
    arch.id !== null && data.rangeLists > 0
      ? describeArchetype({ summary: arch.summary, colors: data.colors, macro: arch.macro, keyCards: data.keyCards.map((k) => k.card.name) }).text
      : "";
  const change = share.change === null ? "" : `, ${share.change >= 0 ? "+" : "−"}${Math.abs(share.change).toFixed(1)} points${share.significant ? "" : " (within normal variation)"}`;
  const facts = `${pct(share.share)} of decks in ${monthRangeLabel(f.from, f.to)}${share.rank ? ` (#${share.rank})` : ""}${change}; ${plural(data.rangeDecks.length, "deck")}, ${plural(data.wins, "win")}${
    data.cost.median === null ? "" : `; median list ${money(data.cost.median, data.currency)}`
  }.`;
  return {
    title: `${arch.name} · ${game} archetype`,
    description: `${arch.name} in ${game} Magic: The Gathering. ${about ? `${about} ` : ""}${facts}`,
    ...shareImageMeta(`/archetypes/${arch.slug}/opengraph-image`, data.format, OG_ALT, data.currency),
  };
}

const METHOD_LABEL: Record<string, string> = {
  tcdecks: "tcdecks label",
  label: "MTGTop8 label",
  alias: "label alias",
  linked: "linked tcdecks deck",
  // TopDeck.gg decks: 'linked' (the tcdecks deck of a copy), 'cards', 'alias' (TopDeck's own label as a hint)
  cards: "card-list classifier",
  manual: "set by hand",
};

/**
 * One page per archetype, ordered by what most visits come for: compact hero beside key cards,
 * Results (with the typical list lead), The list over time (with What changed above the heatmap
 * and Last 4 weeks folded below), Share beside a slim Cost panel, and secondary details folded
 * behind native <details> disclosures (Build it in steps, What the field brings against it,
 * Matchups, and About this data).
 */
export default async function ArchetypePage({ params, searchParams }: Props) {
  const data = await loadArchetype(params, searchParams);
  if (data.rangeDecks.length === 0) return <ArchetypeEmpty data={data} />;
  const { arch, f, query, sp } = data;
  const { stories, board, keys, short, gran, evo } = evolutionState(data, sp);
  const marks = banMarks(data.plotMonths, data.bans);
  const typicalId = data.typicalId;
  // What the field sides in against it (lib/hate.ts): the hosers aimed at what the archetype is.
  const tags = hateTags(
    data.colors.join(""),
    data.stats.main.map((s) => ({ name: s.name, type_line: s.oracle_id ? (data.info.get(s.oracle_id)?.type_line ?? null) : null, pct: s.pct, avg: s.avg })),
  );
  const hosers = tags.flatMap((tag) => HOSERS[tag].cards.map((name) => ({ tag, name })));
  const [[typical, typicalCards], hate] = await Promise.all([
    typicalId !== null ? Promise.all([deck(typicalId), deckCards(typicalId, data.currency)]) : Promise.resolve([undefined, []] as const),
    data.hasLists && hosers.length ? hoserUse(arch.id, hosers, f) : Promise.resolve({ lists: 0, uses: [] }),
  ]);
  // The typical list in the order to buy it (lib/build-order.ts), from how many lists play each card.
  const shareOf = (rows: { key: string; pct: number }[]) => new Map(rows.map((r) => [r.key, r.pct]));
  const steps = buildOrder(
    typicalCards.map((c) => ({ key: cardKeyOf(c), name: c.name, board: c.board, qty: c.qty, price: c.price, type_line: c.type_line })),
    shareOf(data.stats.main),
    shareOf(data.stats.side),
  );
  const typicalPrice = typicalId !== null ? data.listPrice.get(typicalId) : undefined;
  const topDriver = data.cost.drivers[0];
  const endLabel = (k: string) => (gran === "week" ? short(k) : gran === "month" ? compactMonth(k) : periodSpan(k, k, gran));
  const storyBans = [...new Set(data.bans.map((b) => keys.indexOf(periodOf(b.date, gran))).filter((i) => i >= 0))];
  const storyEmpty = whatChangedEmpty(evo.rules, gran, storyPoints(evo).length === 0, board);
  const hateShown = hateRows(tags, hate.uses, hate.lists);
  const hasBuild = Boolean(typical && steps.length);
  const hasMatchups = Boolean(data.matchups && (data.matchups.cells.length || data.matchups.mirror || data.matchups.thin));
  const hasMore = hasBuild || hateShown.length > 0 || hasMatchups || data.profile.classified;

  // Compact jump bar (4 links max): matches page order and stays on one row even on phones.
  const sections: SectionLink[] = [
    { href: "#results-h", label: "Decks", main: true },
    ...(data.hasLists ? [{ href: "#evo-h", label: "List over time" }] : []),
    { href: "#share-h", label: "Share & cost" },
    ...(hasMore ? [{ href: "#more-h", label: "More" }] : []),
  ];
  const presets = rangePresets(data.allMonths[0], data.allMonths[data.allMonths.length - 1]);
  const filterWords = filterChips(f, presets, { last: data.allMonths[data.allMonths.length - 1], byRules: profile(data.format).context === "ruleset", compact: true });

  const count = (pick: (d: (typeof data.rangeDecks)[number]) => string | null) => {
    const m = new Map<string, number>();
    for (const d of data.rangeDecks) {
      const k = pick(d);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, 12);
  };

  // Concise headline summaries shown on the collapsed disclosure rows so secondary info is scannable at a glance.
  const recentSummary = (() => {
    const r = data.recent;
    if (!r) return null;
    if (!r.enough) return "too few lists yet";
    const parts = [
      r.rising.length ? `${r.rising.length} picked up` : null,
      r.falling.length ? `${r.falling.length} dropped` : null,
    ].filter(Boolean);
    return parts.length ? parts.join(", ") : "no big moves";
  })();

  const hateSummary = hateShown
    .slice(0, 3)
    .map((r) => `${pct(r.any, 0)} ${r.label}`)
    .join(" · ");

  const matchupSummary = (() => {
    const m = data.matchups;
    if (!m) return "";
    const named = m.cells.filter((c) => m.names.has(c.b));
    const best = named.find((c) => c.p > 0.5);
    const worst = [...named].reverse().find((c) => c.p < 0.5);
    const parts = [
      best ? `best vs ${m.names.get(best.b)!.name} (${cellPct(best.p)})` : null,
      worst ? `worst vs ${m.names.get(worst.b)!.name} (${cellPct(worst.p)})` : null,
    ].filter(Boolean);
    if (parts.length) return parts.join(" · ");
    if (m.mirror) return plural(m.mirror.matches, "mirror match");
    return `${plural(m.thin, "match")} (thin sample)`;
  })();

  const share = (
    <Section id="share-h" title="Share of the field" className="min-w-0">
      <p className="mt-1 mb-3 text-[14px] text-muted">
        Monthly share of decks, {monthLabel(data.plotMonths[0])} – {monthLabel(f.to)}; the shaded band is the selected range
        {marks.length ? (
          <>
            , dashed lines are ban-list changes (
            <Link prefetch={false} className="link" href={`/bans?${query}`}>
              Ban watch
            </Link>
            )
          </>
        ) : (
          ""
        )}
        {data.partialMonth && data.plotMonths.includes(data.partialMonth) ? `; the hollow dot is ${monthLabel(data.partialMonth)}, still filling in` : ""}.
      </p>
      <ShareLineSvg
        months={data.plotMonths}
        values={data.monthlyShare}
        name={`${arch.name} share`}
        highlight={[f.from, f.to]}
        marks={marks}
        color={archetypeLineColor(arch.name)}
        partial={data.partialMonth}
      />
      <details className="mt-2 text-[14px]">
        <summary className="inline-flex min-h-8 cursor-pointer items-center underline decoration-1 underline-offset-[3px]">View as table</summary>
        <TableScroll label={`${arch.name} share of the field by month, scrolls sideways`} className="mt-2">
          <table className="data-table max-w-xs text-[14px]">
            <caption className="sr-only">{arch.name} share of the field by month</caption>
            <thead>
              <tr>
                <th scope="col" className="pr-4">
                  Month
                </th>
                <th scope="col" className="text-right">
                  Share
                </th>
              </tr>
            </thead>
            <tbody>
              {data.plotMonths.map((m, i) => (
                <tr key={m}>
                  <th scope="row" className="py-1 pr-4 text-left font-normal">
                    {monthLabel(m)}
                    {m === data.partialMonth ? " (so far)" : ""}
                  </th>
                  <td className="num py-1 text-right">{data.monthlyShare[i] === null ? "–" : `${data.monthlyShare[i]!.toFixed(1)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </details>
    </Section>
  );

  const typicalLead = typical ? (
    <div className="mt-2.5 text-[14px] text-ink-2">
      <p>
        Typical list (closest to the average):{" "}
        <DeckLink id={typical.id} format={data.format} url={typical.url} source={typical.source}>
          {typical.player || "Unknown"}, {typical.event}
        </DeckLink>
        {typicalPrice ? <span className="num"> · {money(typicalPrice.price, data.currency)}</span> : null}
      </p>
      <FinishLine currency={data.currency} />
    </div>
  ) : null;

  const evoLead = (
    <div id="what-changed" className="mt-4 scroll-mt-32 border-t border-line pt-3">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="micro">What changed{board === "side" ? " in the sideboard" : ""}</h3>
        <p className="meta">
          {board === "side" ? "Sideboard" : "Main deck"} · last {keys.length} {unitWord(gran, keys.length)}
        </p>
      </div>
      <WhatChanged
        format={data.format}
        stories={stories}
        board={board}
        ends={keys.length ? (i) => endLabel(keys[i]) : undefined}
        bans={storyBans}
        unit={gran}
        empty={storyEmpty}
        wide
      />
      {stories.length > 0 && evo.rules.blocks > 0 && (
        <p className="meta mt-2">
          Each story compares the earliest, middle and latest third of the lists; every move shown is beyond normal variation.
        </p>
      )}
    </div>
  );

  const evoRecent =
    data.recent && data.hasLists ? (
      <details id="recent-h" className="arch-fold mt-4 scroll-mt-32 text-[14px]">
        <summary>
          <span className="font-semibold text-ink">Last {RECENT_WEEKS} weeks</span>
          {recentSummary ? <span className="meta min-w-0 truncate">· {recentSummary}</span> : null}
        </summary>
        <RecentMoves recent={data.recent} since={data.evoWeeks[data.evoWeeks.length - RECENT_WEEKS]} format={data.format} query={query} bare />
      </details>
    ) : null;

  return (
    // Headings clear the sticky header and the section bar (61 + ~45 px) when a link scrolls to them. The bar sits flush
    // under the header (over main's top padding), with a small gap before the filter bar.
    <div className="space-y-12 [&_[id]]:scroll-mt-32">
      <FoldHashOpener />
      <SectionNav links={sections} filters={filterWords} className="-mt-6 mb-2 md:mb-5" />
      <ArchetypeHeader data={data} />

      {/* OwnedList context for the typical list (Results lead & Build it in steps): renders only its children. */}
      <OwnedList rows={typical ? packRows(typicalCards) : []}>
        <Results data={data} sp={sp} lead={typicalLead} />

        {data.hasLists && <EvolutionView data={data} sp={sp} lead={evoLead} after={evoRecent} />}

        <div className="grid items-start gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          {share}
          <CostPanel
            format={data.format}
            ce={data.ce}
            cost={data.cost}
            currency={data.currency}
            priceDate={data.priceDate}
            withoutHref={topDriver ? `${withQuery(archetypePath(arch.slug, query), { not: topDriver.key })}#results` : undefined}
            compact
          />
        </div>

        {hasMore && (
          <Section id="more-h" title={`More about ${arch.name}`} className="min-w-0">
            <div className="mt-2">
              {hasBuild && typical && (
                <details id="build-h" className="arch-fold scroll-mt-32 text-[14px]">
                  <summary>
                    <span className="font-semibold text-ink">Build it in steps</span>
                    <span className="meta min-w-0 truncate">
                      · typical list{typicalPrice ? ` (${money(typicalPrice.price, data.currency)}, ${plural(steps.length, "step")})` : ` (${plural(steps.length, "step")})`}
                    </span>
                  </summary>
                  <BuildSteps
                    steps={steps}
                    deckHref={deckPath(typical.id, data.format)}
                    listName={`${typical.player || "Unknown"}, ${typical.event}`}
                    editHref={buildPath(arch.slug, query)}
                    currency={data.currency}
                    format={data.format}
                    bare
                  />
                </details>
              )}

              {hateShown.length > 0 && (
                <details id="hate-h" className="arch-fold scroll-mt-32 text-[14px]">
                  <summary>
                    <span className="font-semibold text-ink">What the field brings against it</span>
                    {hateSummary ? <span className="meta min-w-0 truncate">· {hateSummary}</span> : null}
                  </summary>
                  <FieldHate rows={hateShown} lists={hate.lists} name={arch.name} format={data.format} query={query} bare />
                </details>
              )}

              {hasMatchups && (
                <details id="matchups-h" className="arch-fold scroll-mt-32 text-[14px]">
                  <summary>
                    <span className="font-semibold text-ink">Matchups</span>
                    {matchupSummary ? <span className="meta min-w-0 truncate">· {matchupSummary}</span> : null}
                  </summary>
                  <Matchups data={data.matchups} name={arch.name} query={query} bare />
                </details>
              )}

              {data.profile.classified && (
                <details className="arch-fold text-[14px]">
                  <summary>
                    <span className="font-semibold text-ink">About this data</span>
                    <span className="meta min-w-0 truncate">· variant names, source labels, classification</span>
                  </summary>
                  <div className="grid gap-6 pb-4 pt-2 sm:grid-cols-3">
                    <LabelList
                      title="Variant names"
                      note="MTGTop8 deck names"
                      rows={count((d) => (d.variant && d.variant !== arch.name ? d.variant : null))}
                    />
                    <LabelList title="Source labels" note="names the sources gave decks mapped here" rows={count((d) => d.label)} />
                    <LabelList
                      title="How decks were classified"
                      note="see Methodology"
                      rows={count((d) => METHOD_LABEL[d.method ?? ""] ?? d.method ?? "unknown")}
                    />
                  </div>
                </details>
              )}
            </div>
          </Section>
        )}
      </OwnedList>
    </div>
  );
}

/**
 * What changed with no stories: too few lists to read (the rules' own minimums), or no card moved
 * enough. Premodern months keep their original sentence.
 */
function whatChangedEmpty(rules: EvoRules, gran: Gran, tooFew: boolean, board: Board): string | undefined {
  const side = board === "side" ? "sideboard " : "";
  if (tooFew)
    return rules.blocks
      ? `Too few card lists to tell yet: What changed compares the earliest, middle and latest third of the lists, and needs ${rules.blocks * rules.minBlockLists} or more over at least ${rules.minPeriods} ${unitWord(gran, rules.minPeriods)}.`
      : `Too few card lists to tell yet: What changed needs ${rules.minPeriods} ${unitWord(gran, rules.minPeriods)} with at least ${rules.minLists} lists each.`;
  if (!rules.z) return undefined;
  return `No big ${side}changes to report: no card moved by ${rules.move} points or more ${
    rules.blocks ? "between the thirds of the lists" : `across ${unitWord(gran, 2)} with at least ${rules.minLists} lists`
  } beyond normal variation.`;
}

function LabelList({ title, note, rows }: { title: string; note: string; rows: [string, number][] }) {
  return (
    <div className="min-w-0">
      <h3 className="text-[17px]">{title}</h3>
      <p className="text-[13px] text-muted">{note}</p>
      <RowList
        items={rows}
        rowKey={([label]) => label}
        empty="None in this range."
        emptyClassName="mt-1 text-muted"
        listClassName="mt-1"
        rowClassName="gap-2 py-1 last:border-b-0"
        left={([label]) => <span className="min-w-0 truncate">{label}</span>}
        right={([, n]) => <span className="num text-muted">{n}</span>}
      />
    </div>
  );
}
