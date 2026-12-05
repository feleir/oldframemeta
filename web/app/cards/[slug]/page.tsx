import type { Metadata } from "next";
import FoldHashOpener from "@/components/archetype/FoldHashOpener";
import SectionNav, { type SectionLink } from "@/components/archetype/SectionNav";
import CardHero, { cardSentence } from "@/components/card/CardHero";
import RuleSets from "@/components/card/RuleSets";
import { CardResults, PlayByMonth, PlayedWith, PriceHistory, PricePanel, WhereItsPlayed } from "@/components/card/sections";
import FilterBar from "@/components/FilterBar";
import Breadcrumb from "@/components/ui/Breadcrumb";
import Section from "@/components/ui/Section";
import { filterChips, rangePresets } from "@/lib/filter-chips";
import { monthsBetween, type SearchParams } from "@/lib/filters";
import { pct } from "@/lib/format";
import { formatLabel, profile } from "@/lib/formats";
import { shareImageMeta } from "@/lib/site";
import { loadCard } from "./_lib/load";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const data = await loadCard(params, searchParams);
  const game = formatLabel(data.format);
  return {
    title: `${data.card.name} · ${game} card`,
    description: `${data.card.name} in ${game} Magic: The Gathering. ${cardSentence(data)} Which archetypes play it, copies, price and the decks that placed with it.`,
    // Same segment as ./opengraph-image.tsx: the URL carries the format and the currency (unfurl bots send no cookies).
    ...shareImageMeta(`/cards/${(await params).slug}/opengraph-image`, data.format, `${data.card.name}: play rate, price and the archetypes playing it`, data.currency),
  };
}

/**
 * One page per card, in the request's format: sticky SectionNav, hero (image, play rate, change, copies, price),
 * price beside play rate by month (and Old School rule sets), where it is played by archetype, decks that placed
 * with it, and secondary analyses (Played alongside & Beyond its archetype) folded behind native <details>.
 */
export default async function CardPage({ params, searchParams }: Props) {
  const data = await loadCard(params, searchParams);
  const path = `/cards/${(await params).slug}`;
  const allMonths = monthsBetween(data.allMonths.first, data.allMonths.last);
  const presets = rangePresets(data.allMonths.first, data.allMonths.last);
  const filterWords = filterChips(data.f, presets, {
    last: data.allMonths.last,
    byRules: profile(data.format).context === "ruleset",
    compact: true,
  });

  const coLists = data.co[0]?.card_lists ?? data.range.main;
  const hasPlayedWith = coLists > 0;
  const firstHere = data.coHere[0];
  const hasBeyond = Boolean(firstHere && firstHere.card_lists >= 10 && firstHere.base_lists >= 10);
  const coSummary =
    coLists < 3 || data.co.length === 0
      ? "too few lists yet"
      : data.co
          .slice(0, 3)
          .map((c) => `${c.name} (${pct(c.card_lists ? c.with_n / c.card_lists : 0, 0)})`)
          .join(" · ");

  const sections: SectionLink[] = [
    { href: "#price-h", label: "Price" },
    { href: "#play-h", label: "Play rate" },
    ...(data.rules ? [{ href: "#rules-h", label: "Rule sets" }] : []),
    ...(data.uses.length > 0 ? [{ href: "#where-h", label: "Archetypes" }] : []),
    ...(data.finishes.length > 0 ? [{ href: "#results-h", label: "Results", main: true }] : []),
    ...(hasPlayedWith ? [{ href: "#more-h", label: "More" }] : []),
  ];

  return (
    <div className="space-y-12 [&_[id]]:scroll-mt-32">
      <FoldHashOpener />
      <SectionNav links={sections} filters={filterWords} className="-mt-6 mb-2 md:mb-5" />
      <div>
        <FilterBar path={path} filters={data.f} months={allMonths} />
        <Breadcrumb items={[{ label: "Cards", href: "/cards" }, { label: data.card.name }]} />
        <CardHero data={data} />
      </div>
      {/* Price first in reading order (phones see it right after the hero); from 1024 px it is the right-hand column. */}
      <div className="grid items-start gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="min-w-0 space-y-12 lg:col-start-2 lg:row-start-1">
          <PricePanel data={data}>
            <PriceHistory data={data} />
          </PricePanel>
          <RuleSets data={data} />
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <PlayByMonth data={data} />
        </div>
      </div>
      <WhereItsPlayed data={data} />
      <CardResults data={data} sp={data.sp} path={path} />
      {hasPlayedWith && (
        <Section id="more-h" title={`More about ${data.card.name}`} className="min-w-0">
          <div className="mt-2">
            <details className="arch-fold scroll-mt-32 text-[14px]">
              <summary>
                <span className="font-semibold text-ink">{hasBeyond ? "Played alongside & beyond its archetype" : "Played alongside"}</span>
                {coSummary ? <span className="meta min-w-0 truncate">· {coSummary}</span> : null}
              </summary>
              <div className="pb-4 pt-1 [&>section]:border-t-0 [&>section]:pt-0 [&>section>h2]:sr-only">
                <PlayedWith data={data} />
              </div>
            </details>
          </div>
        </Section>
      )}
    </div>
  );
}
