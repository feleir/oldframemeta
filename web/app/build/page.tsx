// /build: the deck builder. Opens a copy of a deck (`?deck=<id>`) or of an archetype's typical list
// (`?arch=<slug>`), or starts an empty list from one card (`?card=<name>`: its copies, compared with the
// archetype that plays it most, its "Played alongside" cards on offer), with the page filters (from/to, minPlayers, platform, top8, region, rules) as the
// comparison base; the editor (components/build/Builder.tsx) then keeps the deck in the URL's fragment
// and in localStorage, and runs every check in the browser on the archetype's numbers (app/api/build).
// The plain /build page (no query) is what a shared link opens: the browser reads the deck from the
// fragment (lib/builder.ts explains why a fragment), or the last deck edited here.
// Not indexed: every deck is one visitor's.
import type { Metadata } from "next";
import Link from "next/link";
import Builder, { type Initial } from "@/components/build/Builder";
import { Arrow } from "@/components/ui/Glyph";
import InfoTooltip from "@/components/ui/InfoTooltip";
import PageHeader from "@/components/ui/PageHeader";
import type { Base, Line } from "@/lib/builder";
import { seedCopies } from "@/lib/builder-advice";
import { buildCards, seedBase } from "@/lib/builder-queries";
import { cardKeyOf } from "@/lib/cards";
import { marketplace } from "@/lib/currency";
import { filterParamsOf, type SearchParams } from "@/lib/filters";
import { formatLabel, printingNote, profile } from "@/lib/formats";
import { currentFormat } from "@/lib/mode";
import { pageFilters } from "@/lib/page-filters";
import { archetypesWithDecks, deckCards, deckPage, fieldCounts, typicalList } from "@/lib/queries";
import { inFormat, one } from "@/lib/routes";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const game = formatLabel(await currentFormat());
  return {
    title: `Deck builder · ${game}`,
    description: `Edit a copy of a ${game} deck and see, as you go, how it compares with its archetype's lists: staples, mana, curve, price and legality.`,
    robots: { index: false, follow: false },
  };
}

export default async function BuildPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const { f, last, format: fmt, currency, ce } = await pageFilters(sp);
  // The archetypes with their decks in the range: the builder's picker puts the most played first.
  const [archs, counts] = await Promise.all([archetypesWithDecks(fmt), fieldCounts(f, f.from, f.to)]);
  const decksOf = new Map<number, number>();
  for (const c of counts) if (c.aid !== null) decksOf.set(c.aid, (decksOf.get(c.aid) ?? 0) + Number(c.n));
  const base: Omit<Base, "arch"> = filterParamsOf(f);

  // The list to start from: the deck asked for, else the archetype's typical list in the range.
  let initial: Initial | null = null;
  let problem: string | null = null;
  const deckId = Number(one(sp.deck));
  const archSlug = one(sp.arch);
  const seedName = one(sp.card)?.slice(0, 141);
  if (Number.isSafeInteger(deckId) && deckId > 0) {
    const d = await deckPage(deckId);
    if (!d?.lid) problem = d ? "This deck has no card list on the site." : "No deck with that number.";
    else {
      const slug = archs.find((a) => a.id === d.archetype_id)?.slug ?? (archSlug && archs.some((a) => a.slug === archSlug) ? archSlug : null);
      initial = await startFrom(
        d.lid,
        { ...base, arch: slug },
        deckId,
        `${d.player || "Unknown player"}'s ${d.archetype ?? "deck"}, ${d.event ?? "an event"}`,
      );
    }
  } else if (archSlug) {
    const a = archs.find((x) => x.slug === archSlug);
    const lid = a && a.id !== null ? await typicalList(a.id, f, f.from, f.to) : null;
    if (!a) problem = "No archetype by that name in this format.";
    else if (lid === null) problem = `No ${a.name} card lists in this range: try a longer one.`;
    else initial = await startFrom(lid, { ...base, arch: a.slug }, lid, `the typical ${a.name} list`);
  } else if (seedName) {
    const [card] = await buildCards([], [seedName], fmt, currency);
    if (!card) problem = `No card named “${seedName}” in ${formatLabel(fmt)}.`;
    else {
      const seedArch = await seedBase(card.key, f, archs);
      initial = {
        base: { ...base, arch: seedArch?.slug ?? null },
        deck: null,
        label: card.name,
        origin: !seedArch
          ? `A new list started from ${card.name}.`
          : seedArch.board === "main"
            ? `A new list started from ${card.name}, compared with ${seedArch.name}, the archetype that main-decks it in the largest share of its lists.`
            : `A new list started from ${card.name}, in the sideboard: no archetype main-decks it in the range. Compared with ${seedArch.name}, whose lists sideboard it most.`,
        seed: card.name,
        lines: [
          {
            key: card.key,
            name: card.name,
            board: seedArch?.board ?? "main",
            qty: seedCopies(card),
          },
        ],
        cards: [card],
      };
    }
  }

  async function startFrom(lid: number, b: Base, deck: number, label: string): Promise<Initial> {
    const cards = await deckCards(lid, currency);
    const lines: Line[] = cards.map((c) => ({
      key: cardKeyOf({ oracle_id: c.oracle_id, name: c.raw_name }),
      name: c.name,
      board: c.board,
      qty: c.qty,
    }));
    const details = await buildCards(
      cards.flatMap((c) => (c.oracle_id ? [c.oracle_id] : [])),
      [],
      fmt,
      currency,
    );
    return { base: b, deck, label, lines, cards: details };
  }

  // From 1280 px the builder is wider than the site's column (up to 1280 px, 16 px from the window's edges,
  // centred): main deck, sideboard and the checks rail side by side need it (components/build/Builder.tsx).
  return (
    <div className="xl:ml-[calc(50%-min(50vw-16px,640px))] xl:w-[min(calc(100vw-32px),1280px)]">
      {/* The intro is behind the title's ⓘ: on this page the list is what people come for, and it pushed it down. */}
      <PageHeader
        kicker={<>Deck builder · {formatLabel(fmt)}</>}
        title="Deck builder"
        kickerClassName="max-md:hidden"
        titleClassName="max-md:text-[26px]"
        titleAside={
          <InfoTooltip label="About the deck builder" align="start" wide>
              Edit a copy of a list. The checks compare it with the archetype&apos;s tournament lists as you go: what most of them play, their mana
              and curve. They say what other lists do, not what wins. Prices are the cheapest {marketplace(currency)} {printingNote(fmt, ce)}. The
              deck stays in this page&apos;s link and in this browser; <b>Save deck</b> keeps it in My decks. Saved decks live in this browser
              only; export them to keep a copy.
          </InfoTooltip>
        }
      />
      {problem && (
        <p className="mt-4 text-[15px]" role="status">
          {problem}{" "}
          <Link prefetch={false} href={inFormat("/archetypes", fmt)} className="link">
            Pick an archetype <Arrow />
          </Link>
        </p>
      )}
      <Builder
        initial={initial}
        format={fmt}
        formatName={formatLabel(fmt)}
        currency={currency}
        ce={profile(fmt).collectorsEdition ? ce : null}
        archetypes={archs.filter((a) => a.id !== null).map((a) => ({ slug: a.slug, name: a.name, decks: decksOf.get(a.id!) ?? 0 }))}
        lastMonth={last}
      />
    </div>
  );
}
