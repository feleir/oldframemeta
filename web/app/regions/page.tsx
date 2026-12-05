import type { Metadata } from "next";
import { Arrow } from "@/components/ui/Glyph";
import Link from "next/link";
import { redirect } from "next/navigation";
import FilterBar from "@/components/FilterBar";
import PageHeader from "@/components/ui/PageHeader";
import { aidKey } from "@/lib/aggregate";
import { monthRangeLabel } from "@/lib/dates";
import { filtersQuery, type SearchParams } from "@/lib/filters";
import { pct, plural } from "@/lib/format";
import { archetypes, countryCounts } from "@/lib/queries";
import { formatLabel, profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { archetypePath, inFormat } from "@/lib/routes";

export const dynamic = "force-dynamic";
export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} metas by region`,
    description: `The ${game} Magic: The Gathering meta country by country: each scene's most played archetypes.`,
  };
}

const MIN_DECKS = 30; // a region needs this many decks in the range to be shown

export default async function RegionsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f: parsed, allMonths, format: fmt } = await pageFilters(sp);
  // No located regions in this format (Old School events carry no country): the archetypes page instead.
  if (!profile(fmt).regions) redirect(inFormat("/archetypes", fmt));
  const f = { ...parsed, country: null };
  const archs = new Map((await archetypes()).map((a) => [aidKey(a.id), a]));
  const rows = await countryCounts(f);

  const by = new Map<string, { decks: number; arch: { aid: number | null; n: number }[] }>();
  for (const r of rows) {
    const e = by.get(r.country) ?? { decks: 0, arch: [] };
    e.decks += r.n;
    e.arch.push({ aid: r.aid, n: r.n });
    by.set(r.country, e);
  }
  const regions = [...by]
    .filter(([, e]) => e.decks >= MIN_DECKS)
    .sort((a, b) => b[1].decks - a[1].decks);
  const query = filtersQuery(f);

  return (
    <div>
      <FilterBar path="/regions" filters={f} months={allMonths} region={false} />
      <PageHeader kicker={<>Metas by region · {formatLabel(f.format ?? "premodern")}</>} title="Regions">
        Each scene&apos;s most played archetypes in {monthRangeLabel(f.from, f.to)}, from events whose name gives a location (about
        half of all events; online events have none). Regions with at least {MIN_DECKS} decks. Pick one to see its full meta.
      </PageHeader>
      {regions.length === 0 ? (
        <p className="panel mt-6 pt-3 text-ink-2">Not enough located events in this range. Try a longer range.</p>
      ) : (
        <ul className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
          {regions.map(([country, e]) => {
            const top = e.arch.filter((a) => a.aid !== null).slice(0, 3);
            return (
              <li key={country} className="panel min-w-0 pt-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-[21px] leading-[1.2]">
                    <Link prefetch={false} className="link" href={`/?${filtersQuery({ ...f, country })}`}>
                      {country}
                    </Link>
                  </h2>
                  <span className="meta num">{plural(e.decks, "deck")}</span>
                </div>
                <ol className="mt-2">
                  {top.map((a, i) => {
                    const arch = archs.get(aidKey(a.aid));
                    return (
                      <li key={aidKey(a.aid)} className="flex items-center justify-between gap-2 border-b border-line py-1.5">
                        <span className="min-w-0 truncate">
                          <span className="num mr-2 font-mono text-[12.5px] text-muted">{i + 1}</span>
                          {arch ? (
                            <Link prefetch={false} className="link" href={archetypePath(arch.slug, filtersQuery({ ...f, country }))}>
                              {arch.name}
                            </Link>
                          ) : (
                            "Unclassified"
                          )}
                        </span>
                        <span className="num">{pct(a.n / e.decks)}</span>
                      </li>
                    );
                  })}
                </ol>
                <p className="mt-2 text-[14px]">
                  <Link prefetch={false} className="link" href={`/?${filtersQuery({ ...f, country })}`}>
                    {country} meta <Arrow />
                  </Link>
                </p>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-6 text-[13px] text-muted">
        Shares within each region. Small scenes swing a lot from month to month; compare with the{" "}
        <Link prefetch={false} className="link" href={`/?${query}`}>
          whole field
        </Link>
        .
      </p>
    </div>
  );
}
