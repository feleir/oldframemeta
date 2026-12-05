// /decks: every card list in the range that matches a card filter, newest first, across all
// archetypes: "has anyone played X with Y?" in one page. Without cards it only asks for them (no
// query). The card filter is the one Archetypes, Rogue and Results share (lib/card-filter.ts). Each
// row says how many copies the list plays of the searched cards; ticking 2–4 rows compares them
// (/compare). On phones the split by archetype comes first as one compact row.
import type { Metadata } from "next";
import Link from "next/link";
import CardsFilter, { NoCardMatches } from "@/components/CardsFilter";
import CompareForm from "@/components/CompareForm";
import FilterBar from "@/components/FilterBar";
import RogueList from "@/components/RogueList";
import PageHeader from "@/components/ui/PageHeader";
import Pager from "@/components/ui/Pager";
import Section from "@/components/ui/Section";
import { copiesText, type CardFilterSpec } from "@/lib/card-filter";
import { compareHidden } from "@/lib/compare";
import { cardFilterQuery, pageCardTerms } from "@/lib/card-filter-server";
import { monthRangeLabel } from "@/lib/dates";
import { filtersQuery, type SearchParams } from "@/lib/filters";
import { plural } from "@/lib/format";
import { formatLabel, profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { archetypes, deckSearch, listCardCopies, mostPlayedCardNames, playedCardNames, type Finish } from "@/lib/queries";
import { archetypePath, one } from "@/lib/routes";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `${game} deck search by card`,
    description: `Every ${game} Magic: The Gathering list that plays the cards you pick, or leaves them out, newest first, with placing and price.`,
  };
}

/** Cards offered before one is picked. */
const EXAMPLES = 8;

const PER_PAGE = 25;
export default async function DecksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, first, last, allMonths, format: fmt, currency } = await pageFilters(sp);
  const prof = profile(fmt);
  const cf = await pageCardTerms(sp);
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const query = filtersQuery(f);
  const href = (spec: CardFilterSpec, range = f) => `/decks?${cardFilterQuery(range, {}, spec)}`;

  const [names, archs, found, examples] = await Promise.all([
    playedCardNames(f, f.from, f.to),
    archetypes(),
    cf.active ? deckSearch(f, cf.terms, page, PER_PAGE, currency) : Promise.resolve(null),
    // Before a card is picked: the most played cards to start from (the empty page was a dead end on phones).
    cf.active ? Promise.resolve([]) : mostPlayedCardNames(fmt, EXAMPLES).catch(() => []),
  ]);
  const nameOf = new Map(archs.map((a) => [a.id, a]));
  const total = found?.total ?? 0;
  const pages = found?.pages ?? 1;
  const at = found?.page ?? 1;
  const rows: Finish[] = (found?.rows ?? []).map((l) => ({
    ...l,
    archetype_id: l.aid,
    archetype: l.aid === null ? null : (nameOf.get(l.aid)?.name ?? null),
    event_url: null,
  }));
  // The copies of the "with" cards each shown list plays (its deck_cards rows of those cards only).
  const withCards = cf.spec.terms.flatMap((t, i) => (t.mode === "with" ? [{ key: cf.keys[i], name: cf.cards[i].name }] : []));
  const copies = withCards.length ? await listCardCopies([...new Set(rows.flatMap((r) => (r.lid === null ? [] : [r.lid])))], withCards.map((c) => c.key)) : [];
  const notes = new Map(rows.map((r) => [r.id, copiesText(withCards, copies.filter((c) => Number(c.lid) === r.lid))]));
  // How the matching lists split between archetypes, most first: where the cards are played.
  const split: [number | null, number][] = (found?.byArch ?? []).map((r) => [r.aid, r.n]);
  const archHref = (slug: string) => `${archetypePath(slug, cardFilterQuery(f, {}, cf.spec))}#results`;
  const pageHref = (n: number) => {
    const p = new URLSearchParams(cardFilterQuery(f, {}, cf.spec));
    if (n > 1) p.set("page", String(n));
    return `/decks?${p}`;
  };

  return (
    <div>
      <FilterBar path="/decks" filters={f} months={allMonths} extra={cf.params} />
      <PageHeader kicker={<>Deck search · {formatLabel(fmt)}</>} title="Decks with your cards">
        Every card list in {monthRangeLabel(f.from, f.to)} that plays the cards you pick (or leaves them out), whatever its archetype, newest first.
        {(f.from > first || f.to < last) && (
          <>
            {" "}
            <Link prefetch={false} href={href(cf.spec, { ...f, from: first, to: last })} className="link">
              Search the whole history
            </Link>{" "}
            ({monthRangeLabel(first, last)}).
          </>
        )}
      </PageHeader>

      <div className="mt-5 mb-6">
        <CardsFilter
          action="/decks"
          spec={cf.spec}
          cards={cf.cards}
          hidden={Object.fromEntries(new URLSearchParams(query))}
          names={names}
          href={(spec) => href(spec)}
          example={prof.exampleCard}
          listId="decks-cards"
          note="Decks without a card list cannot match."
        />
      </div>

      {!cf.active ? (
        <div className="max-w-[70ch] text-[15px] text-ink-2">
          {examples.length > 0 && (
            <>
              <p className="micro">Start from one of the most played cards</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {examples.map((name) => (
                  <li key={name}>
                    <Link
                      prefetch={false}
                      href={href({ terms: [{ value: name, mode: "with" }], match: "all", board: null })}
                      className="inline-flex min-h-10 items-center rounded-[4px] border border-control bg-surface px-3 text-[14px] text-ink hover:bg-sunken"
                    >
                      {name}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-4">
            Or type any card above. To see which archetypes play a card, use{" "}
            <Link prefetch={false} href={`/archetypes?${query}`} className="link">
              Archetypes
            </Link>
            , which takes the same cards.
          </p>
        </div>
      ) : total === 0 ? (
        <NoCardMatches
          spec={cf.spec}
          cards={cf.cards}
          href={(spec) => href(spec)}
          allTime={f.from > first || f.to < last ? href(cf.spec, { ...f, from: first, to: last }) : null}
          what="No list"
        />
      ) : (
        <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
          <Section
            id="lists-h"
            title={<>{plural(total, "list")} <span className="text-[0.7em] font-normal text-muted">{cf.text}</span></>}
            className="min-w-0"
          >
            {split.length > 1 && (
              <p className="mt-2 flex gap-x-3 overflow-x-auto pb-1 text-[13.5px] whitespace-nowrap lg:hidden" aria-label="By archetype">
                <span className="micro self-center">By archetype</span>
                {split.slice(0, 12).map(([aid, n]) => {
                  const a = aid === null ? null : nameOf.get(aid);
                  return (
                    <span key={String(aid)}>
                      {a ? (
                        <Link prefetch={false} href={archHref(a.slug)} className="link">
                          {a.name}
                        </Link>
                      ) : (
                        <span className="text-muted">Unclassified</span>
                      )}{" "}
                      <span className="num text-muted">{n}</span>
                    </span>
                  );
                })}
                {split.length > 12 && <span className="text-muted">+{split.length - 12} more</span>}
              </p>
            )}
            <div className="mt-2">
              <RogueList finishes={rows} query={query} currency={currency} format={fmt} notes={notes} compareForm="cmp" />
            </div>
            <CompareForm id="cmp" hidden={compareHidden(query)} />
            <Pager page={at} pages={pages} href={pageHref} prev="Newer" next="Older" />
          </Section>
          <Section id="split-h" title="By archetype" size="none" className="min-w-0 max-lg:hidden" titleClassName="text-subhead leading-[1.2]">
            <ul className="mt-2 border-t border-line text-[14px]">
              {split.map(([aid, n]) => {
                const a = aid === null ? null : nameOf.get(aid);
                return (
                  <li key={String(aid)} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5">
                    {a ? (
                      <Link
                        prefetch={false}
                        href={archHref(a.slug)}
                        className="min-w-0 truncate text-ink hover:underline"
                      >
                        {a.name}
                      </Link>
                    ) : (
                      <span className="text-muted">Unclassified</span>
                    )}
                    <span className="num text-muted">{n}</span>
                  </li>
                );
              })}
            </ul>
          </Section>
        </div>
      )}
    </div>
  );
}
