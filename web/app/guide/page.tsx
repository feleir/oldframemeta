// /guide ("Start here"): for players new to Premodern or Old School. How to find a deck on this site,
// what the deck types mean, the most played Premodern decks by how they play (lib/archetype-guides.ts),
// the words the site uses, and how people get into Old School without a collection, with its rule sets compared
// (lib/rulesets.ts). Static text plus the archetype list (names, types); no filters. In Old School the page follows
// the format: its links stay in Old School, "Getting into Old School" comes first, and the Premodern deck guides
// (Premodern's alone) are a link instead of the table.
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import CardLink from "@/components/CardLink";
import ArticlePart, { type ArticlePartProps } from "@/components/ui/ArticlePart";
import { Arrow } from "@/components/ui/Glyph";
import PageHeader from "@/components/ui/PageHeader";
import TableScroll from "@/components/ui/TableScroll";
import { DIFFICULTY, GUIDES, TYPES } from "@/lib/archetype-guides";
import { currentFormat, type GameFormat } from "@/lib/mode";
import { archetypesWithDecks } from "@/lib/queries";
import { archetypePath, inFormat } from "@/lib/routes";
import { ANTE_CARDS, cardLimit, GENTLEMENS_RULES, GLOBAL_RESTRICTED, LIMIT_CARDS, PROMOS_1994, priceLabel, SOURCES, statusLabel, VARIANTS, X_POINTS } from "@/lib/rulesets";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Start here: a guide for new Premodern and Old School players",
  description:
    "New to Premodern or Old School Magic: The Gathering? How to pick a first deck for your budget, what aggro, tempo, control and combo mean, how the most played decks play, and how to get into Old School.",
};

const ARCHETYPE_EXAMPLES: Record<GameFormat, string> = { premodern: "Burn, Goblins, Stiflenought", oldschool: "The Deck, Robots, Erhnamgeddon" };

const words = (fmt: GameFormat): [string, ReactNode][] => [
  ["Archetype", `A family of decks with the same plan and core cards: ${ARCHETYPE_EXAMPLES[fmt]}. Lists of one archetype differ in their last few cards.`],
  ["List", "The cards one player registered for an event: 60 in the main deck and up to 15 in the sideboard."],
  ["Main deck, sideboard", "The main deck is what you start each match with; between games you may swap in sideboard cards for the opponent you face."],
  ["Staple", "A card most lists of an archetype play."],
  ["Tech", "An unusual card picked for the opponents a player expects."],
  ["Hate, hoser", "A card aimed at one colour or strategy, like Pyroblast against blue decks or Tormod's Crypt against graveyard decks. Mostly played from the sideboard."],
  ["Field, share", "Every reported deck in the range; an archetype's share is its decks out of all of them."],
  [
    "Top 8",
    <>
      The eight best finishers of an event. Many events only publish their top 8, so the data leans towards winning decks (see{" "}
      <Link prefetch={false} className="link" href="/methodology#top8">
        Top-8 bias
      </Link>
      ).
    </>,
  ],
  ["Rogue", "A deck from outside the established metagame: an archetype under 1% of the field, or one no source names."],
  ["pts", "Percentage points: a share going from 5% to 7% moved +2 pts."],
  ["Beyond normal variation", "A change bigger than chance alone would likely make, by a statistical test; small samples move a lot by chance. Marked with a coloured triangle; a grey square is within it."],
  ["Median list", "Half of an archetype's lists cost less, half more. A few expensive lists do not move it."],
  ["Typical list", "The real list closest to the archetype's average list: a good one to copy."],
  ["Paper, MTGO", "Events played in person, and on Magic Online (whose prices differ; prices here are paper prices)."],
  ["Reserved List", "Old cards Wizards of the Coast promised never to reprint. Many Premodern and Old School staples are on it, which keeps them expensive."],
  ["Proxy", "A stand-in for a card you do not own. Only where an event allows them; many Old School events do, up to a limit."],
  ["Cheapest printing", "The least expensive tournament-legal printing of a card, which is what every price here uses unless it says original printing."],
];

export default async function GuidePage() {
  const fmt = await currentFormat();
  // The guides are Premodern's, whatever format the visitor is in.
  const archs = await archetypesWithDecks("premodern");
  const bySlug = new Map(archs.map((a) => [a.slug, a]));
  const guided = Object.entries(GUIDES)
    .map(([slug, g]) => ({ slug, g, arch: bySlug.get(slug) }))
    .filter((x) => x.arch);
  const premodern = fmt === "premodern" ? "" : "?format=premodern";
  const os = fmt === "oldschool";
  // The steps' pages, in the visitor's format.
  const here = (path: string) => inFormat(path, fmt);

  const oldSchool = (
      <Part id="oldschool" title="Getting into Old School">
        <p>
          Old School cards are rare and many are on the Reserved List, so a deck that wins big events can cost as much as a car. Fewer people pay that than
          the prices suggest, and there is no single rulebook: communities run their own rule sets, which differ in a few cards and in which printings
          count. Check the rules of the events near you first; the filter bar&apos;s Rules select shows each rule set&apos;s results.
        </p>
        <OldSchoolRules />
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            Old School prices here count Collectors&apos; and International Edition (square-cornered 1993 printings at a fraction of the price of the
            originals) by default; the header&apos;s CE/IE switch leaves them out. Card and deck pages also show the price in 93/94 printings only, as
            Swedish events ask.
          </li>
          <li>
            Cheap ways in: the{" "}
            <Link prefetch={false} className="link" href={inFormat("/budget", "oldschool")}>
              cheapest lists that made a top 8
            </Link>
            ,{" "}
            <Link prefetch={false} className="link" href={inFormat("/rogue", "oldschool")}>
              Rogue
            </Link>{" "}
            with its list price filter, and{" "}
            <Link prefetch={false} className="link" href={inFormat("/xpoints", "oldschool")}>
              X-point events
            </Link>
            , whose 10-point budget limits how many of the most powerful cards a deck plays.
          </li>
        </ul>
      </Part>
  );

  return (
    <article className="pt-4">
      <PageHeader
        kicker="Start here"
        title="New to Premodern or Old School?"
        titleClassName="max-w-[24ch]"
        introClassName="mt-3 max-w-[66ch] text-lead leading-[1.55] text-ink"
      >
        Both formats are played with old-frame Magic cards. <b>Premodern</b> uses the sets from Fourth Edition to Scourge (1995–2003); <b>Old School</b>{" "}
        (93/94) the very first sets. This page explains how to pick a first deck here and the words the site uses.
      </PageHeader>

      {os && oldSchool}

      <Part id="steps" title="Find a deck in three steps">
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <Link prefetch={false} className="link" href={here("/budget")}>
              Budget
            </Link>
            : the decks that win and fit what you want to spend, with the card that makes each one expensive.
          </li>
          <li>Open an archetype: &ldquo;How it plays&rdquo; says what the deck does, and its results show real lists that placed.</li>
          <li>&ldquo;Build it in steps&rdquo; on the archetype page lists what to buy first and which expensive cards can wait.</li>
        </ol>
      </Part>

      <Part id="types" title="What the deck types mean">
        <dl className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
          {TYPES.map((t) => {
            const examples = guided.filter((x) => (x.arch!.macro ?? "other") === t.key).slice(0, 4);
            return (
              <div key={t.key}>
                <dt className="font-serif text-[19px] font-semibold text-ink">{t.title}</dt>
                <dd className="mt-0.5">
                  {t.text}
                  {!os && examples.length > 0 && (
                    <span className="text-muted">
                      {" "}
                      Premodern examples:{" "}
                      {examples.map((x, i) => (
                        <span key={x.slug}>
                          {i > 0 && ", "}
                          <Link prefetch={false} className="link" href={archetypePath(x.slug, premodern.slice(1))}>
                            {x.arch!.name}
                          </Link>
                        </span>
                      ))}
                      .
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </Part>

      {os ? (
        <Part id="decks" title="Premodern decks by how they play">
          <p>
            The deck guides (each archetype&apos;s plan and how hard it is to play well) are for Premodern for now:{" "}
            <Link prefetch={false} className="link" href="/guide?format=premodern#decks">
              Premodern decks by how they play <Arrow />
            </Link>
          </p>
        </Part>
      ) : (
      <Part id="decks" title="Premodern decks by how they play">
        <p>The most played archetypes of 2026, each in a sentence, with how hard it is to play well. Open one for its lists, cost and results.</p>
        <TableScroll label="Premodern decks by how they play, scrolls sideways" className="relative mt-2">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col" className="pr-3">
                  Archetype
                </th>
                <th scope="col" className="hidden px-3 sm:table-cell">
                  Type
                </th>
                <th scope="col" className="px-3">
                  The plan
                </th>
                <th scope="col" className="hidden pl-3 md:table-cell">
                  Difficulty
                </th>
              </tr>
            </thead>
            <tbody>
              {guided.map(({ slug, g, arch }) => (
                <tr key={slug} className="align-top">
                  <th scope="row" className="py-2 pr-3 text-left">
                    <Link prefetch={false} className="font-semibold text-ink hover:underline" href={archetypePath(slug, premodern.slice(1))}>
                      {arch!.name}
                    </Link>
                  </th>
                  <td className="hidden px-3 py-2 capitalize sm:table-cell">{arch!.macro ?? "other"}</td>
                  <td className="px-3 py-2 text-[14px]">
                    {g.plan}
                    <span className="block text-muted md:hidden">{DIFFICULTY[g.difficulty]}</span>
                  </td>
                  <td className="hidden py-2 pl-3 text-[14px] whitespace-nowrap md:table-cell">{DIFFICULTY[g.difficulty]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </Part>
      )}

      {!os && oldSchool}
      <Part id="words" title="Words used on this site">
        <dl className="grid gap-x-10 gap-y-3 sm:grid-cols-2">
          {words(fmt).map(([w, d]) => (
            <div key={w}>
              <dt className="font-semibold text-ink">{w}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3">
          How the numbers are made:{" "}
          <Link prefetch={false} className="link" href="/methodology">
            Methodology <Arrow />
          </Link>
        </p>
      </Part>
    </article>
  );
}

const yesNo = (b: boolean, yes: string, no: string) => (b ? yes : no);

/**
 * The five Old School variants side by side (lib/rulesets.ts, from the Jan 2025 chart and Eternal Central's rules):
 * mana burn, Fallen Empires, the 1994 promos, the cards whose limit differs, reprints; then what they share (the
 * restricted list, ante cards, deck size), X-points, "Gentlemen's Rules", the usual policies and the sources.
 */
function OldSchoolRules() {
  const rows: { label: ReactNode; cells: string[] }[] = [
    { label: "Mana burn", cells: VARIANTS.map((r) => yesNo(r.manaBurn, "Yes", "No")) },
    { label: "Fallen Empires", cells: VARIANTS.map((r) => yesNo(r.fallenEmpires, "Allowed", "Banned")) },
    {
      label: (
        <>
          1994 promos
          <span className="block text-[12.5px] font-normal text-muted">{PROMOS_1994.join(", ")}</span>
        </>
      ),
      cells: VARIANTS.map((r) => yesNo(r.promos1994, "Allowed", "Banned")),
    },
    ...LIMIT_CARDS.map((c) => ({
      label: <CardLink name={c} format="oldschool" />,
      cells: VARIANTS.map((r) => statusLabel(cardLimit(r, c)).replace(" (restricted)", "")),
    })),
    { label: "Reprints", cells: VARIANTS.map((r) => yesNo(r.pricePolicy === "reprints", "Usually allowed", "Usually not")) },
  ];
  const strong = (c: string) => ["1", "Banned", "No", "Usually not", "no limit"].includes(c);
  return (
    <div className="space-y-2.5">
      <h3 id="rule-sets" className="scroll-mt-20 pt-2 font-serif text-[19px] font-semibold text-ink">
        The rule sets compared
      </h3>
      <TableScroll label="Old School rule sets compared, scrolls sideways">
        <table className="data-table text-[14px]">
          <caption className="sr-only">Old School rule sets: what differs between the five variants</caption>
          <thead>
            <tr>
              <th scope="col" className="pr-3">
                <span className="sr-only">Rule</span>
              </th>
              {VARIANTS.map((r) => (
                <th key={r.key} scope="col" className="px-2 text-center align-bottom">
                  <abbr title={r.label} className="no-underline">
                    {r.short}
                  </abbr>
                  <span className="block font-sans text-[12px] tracking-normal normal-case max-sm:hidden">{r.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="align-top">
                <th scope="row" className="py-1.5 pr-3 text-left font-semibold text-ink">
                  {row.label}
                </th>
                {row.cells.map((c, j) => (
                  <td key={j} className={`num px-2 py-1.5 text-center ${strong(c) ? "font-semibold text-ink" : ""}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      <p className="text-[14px]">
        Numbers are copies per deck, main deck and sideboard together. In every variant: one copy of each card on the restricted list (
        {GLOBAL_RESTRICTED.join(", ")}); ante cards banned ({ANTE_CARDS.join(", ")}); 60 cards or more, up to 15 in the sideboard, four of a card except
        basic lands. There is no single Old School legality: card pages say &ldquo;Legal under all rule sets&rdquo;, &ldquo;Restricted under all rule
        sets&rdquo; or &ldquo;Differs by rule set&rdquo;, and the deck builder checks a list under the rule set you pick.
      </p>
      <ul className="list-disc space-y-1.5 pl-5 text-[14px]">
        <li>
          <b className="text-ink">X-points</b>: Atlantic rules, plus a budget of {X_POINTS.pointBudget} points per deck spent on the most powerful cards (
          <Link prefetch={false} className="link" href={inFormat("/xpoints", "oldschool")}>
            the points list
          </Link>
          ).
        </li>
        <li>
          <b className="text-ink">&ldquo;Gentlemen&apos;s Rules&rdquo;</b>: some groups also ban {GENTLEMENS_RULES.join(" and ")}. A house rule, not a
          variant of its own.
        </li>
        <li>
          <b className="text-ink">Reprints</b> (original art, non-foil, old frame, any language or border colour: Revised, CE/IE, World Championship, Time
          Spiral, 30th Anniversary retro…): usually allowed online and in the U.S., Canada, the UK and the rest of Europe; Swedish events usually ask for
          93/94 printings (Summer Magic excepted). CE/IE and World Championship cards are sometimes treated differently. Prices on this site follow that
          and always say which they are: &ldquo;{priceLabel("originals", true)}&rdquo; for Swedish, else the &ldquo;{priceLabel("reprints", true)}&rdquo; or
          &ldquo;{priceLabel("reprints", false)}&rdquo;, as the CE/IE select in the header is set.
        </li>
        <li>
          The 2020 &ldquo;culturally offensive&rdquo; cards are usually allowed (confirm first); artist proofs, misprints and NFCs are fine as long as they
          cause no confusion; proxies are often fine at smaller events.
        </li>
      </ul>
      <p className="text-[14px]">
        <b className="text-ink">Check with your tournament organiser</b>: events adjust these. Sources:{" "}
        {SOURCES.map((s, i) => (
          <span key={s.url}>
            {i > 0 ? "; " : ""}
            <a className="link" href={s.url} target="_blank" rel="noopener noreferrer">
              {s.label}
            </a>{" "}
            ({s.by}, {s.asOf})
          </span>
        ))}
        .
      </p>
    </div>
  );
}

/** A part of this page: `id` on the section (the in-page links), `h-<id>` on its heading. */
/** The guide's parts, each below the one before. */
const Part = (p: ArticlePartProps) => <ArticlePart className="mt-8" {...p} />;
