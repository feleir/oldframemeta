// /events/[id]: one tournament. The hero (date, where, players, decks recorded, the winner, links to the event on
// its source sites), its field by archetype (decks, share of the decks reported, best placing) and the standings
// (placing, archetype, player, list price), each deck opening its page here (or its source without a list).
// An MTGTop8 event that is the same tournament as a tcdecks one (same_as) redirects to it: the tournament is
// listed once (lib/queries/events.ts). An id known only in the other format opens there; other ids are a 404.
import type { Metadata } from "next";
import Link from "next/link";
import DeckLink from "@/components/DeckLink";
import ArchetypeSwatch from "@/components/ui/ArchetypeSwatch";
import Breadcrumb from "@/components/ui/Breadcrumb";
import { Approx, Arrow } from "@/components/ui/Glyph";
import Section from "@/components/ui/Section";
import TopDeckCredit from "@/components/ui/TopDeckCredit";
import { MAX_COMPARE } from "@/lib/compare";
import { dateLabel } from "@/lib/dates";
import { fieldBreakdown, whereLabel } from "@/lib/events";
import { RULES_FILTER_OPTIONS } from "@/lib/filters";
import { isLeague, placeLabel, placeShort } from "@/lib/finishes";
import { pct, plural, sourceLabel } from "@/lib/format";
import { formatLabel } from "@/lib/formats";
import { money } from "@/lib/prices";
import { archetypePath, formatQuery, inFormat } from "@/lib/routes";
import { slugify } from "@/lib/slug";
import { shareImageMeta } from "@/lib/site";
import { loadEvent } from "./_lib/load";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = (await params).id;
  const { event, decks, format } = await loadEvent(id);
  const win = isLeague(event.name) ? null : decks.find((d) => d.rank_high === 1);
  return {
    title: `${event.name ?? "Event"}, ${dateLabel(event.date)}`,
    description: `${formatLabel(format)} event on ${dateLabel(event.date)} (${whereLabel(event)}${event.players ? `, ${event.players} players` : ""}): ${plural(decks.length, "deck")} recorded${
      win ? `, won by ${win.player || "an unknown player"} with ${win.archetype ?? "an unclassified deck"}` : ""
    }. Field by archetype and standings.`,
    // Same segment as ./opengraph-image.tsx: the URL carries the format (unfurl bots send no cookies); the image has no prices.
    ...shareImageMeta(`/events/${id}/opengraph-image`, format, `${event.name ?? "Event"}: field by archetype`),
  };
}

export default async function EventPage({ params }: Props) {
  const { event, decks, format, currency } = await loadEvent((await params).id);
  const game = formatLabel(format);
  const league = isLeague(event.name);
  const field = fieldBreakdown(decks);
  const win = league ? null : (decks.find((d) => d.rank_high === 1) ?? null);
  const lists = decks.filter((d) => d.lid !== null).length;
  const top = Math.max(1, ...field.map((f) => f.decks));
  const fmtQuery = formatQuery(format);
  const archHref = (name: string | null) => archetypePath(slugify(name ?? "Unclassified"), fmtQuery);
  const sources = [{ source: event.source, url: event.url }, ...event.twins].filter((s) => s.url);
  const rules = RULES_FILTER_OPTIONS.find((r) => r.key === event.ruleset)?.label;
  const partial = !league && event.players !== null && decks.length > 0 && decks.length < event.players;
  const topListed = decks.filter((d) => d.lid !== null).slice(0, MAX_COMPARE);
  const compareHref =
    topListed.length >= 2
      ? inFormat(`/compare?${new URLSearchParams(topListed.map((d) => ["d", String(d.id)])).toString()}`, format)
      : null;

  return (
    <div className="space-y-12">
      <div>
        <Breadcrumb items={[{ label: "Events", href: inFormat("/events", format) }, { label: event.name ?? "Event" }]} />
        <p className="kicker">
          {dateLabel(event.date)} · {whereLabel(event)}
          {rules ? ` · ${rules}` : ""} · {game}
        </p>
        <h1 className="mt-1.5 text-title leading-[1.1] tracking-[-0.015em] md:text-title-lg">{event.name ?? "Unnamed event"}</h1>
        <p className="mt-2 max-w-[70ch] text-body text-ink-2">
          {league ? "An MTGO league: the lists that went 5-0, with no standings. " : ""}
          {sources.length > 0 && (
            <>
              Results from{" "}
              {sources.map((s, i) => (
                <span key={s.url}>
                  {i > 0 ? " and " : ""}
                  <a href={s.url!} target="_blank" rel="noopener noreferrer" className="link">
                    {sourceLabel(s.source)}
                    <Arrow dir="out" className="ml-0.5 opacity-70" />
                  </a>
                </span>
              ))}
              .
            </>
          )}
          {event.source === "topdeck" && (
            <>
              {" "}
              <span className="text-[14px] text-muted">
                <TopDeckCredit inline />.
              </span>
            </>
          )}
        </p>

        <div className="ledger mt-5" style={{ ["--ledger-cols" as string]: 4 }}>
          <div>
            <p className="micro">Players</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{event.players ?? "–"}</p>
            <p className="num mt-0.5 text-[13.5px] text-muted">{event.players ? (league ? "as the source counts them" : "in the event") : "not reported"}</p>
          </div>
          <div>
            <p className="micro">Decks recorded</p>
            <p className="num mt-1 font-serif text-[26px] leading-[1.05] font-semibold md:text-[30px]">{decks.length}</p>
            <p className="num mt-0.5 text-[13.5px] text-muted">{plural(lists, "card list")}</p>
          </div>
          <div>
            <p className="micro">{league ? "Archetypes" : "Winner"}</p>
            <p className="mt-1 truncate font-serif text-[22px] leading-[1.15] font-semibold md:text-[26px]">
              {league ? field.length : win ? (win.archetype ?? "Unclassified") : "–"}
            </p>
            <p className="mt-0.5 truncate text-[13.5px] text-muted">{league ? "among the 5-0 lists" : win ? win.player || "Unknown player" : "not reported"}</p>
          </div>
          <div>
            <p className="micro">Top archetype</p>
            <p className="mt-1 truncate font-serif text-[22px] leading-[1.15] font-semibold md:text-[26px]">{field[0] ? (field[0].archetype ?? "Unclassified") : "–"}</p>
            <p className="num mt-0.5 text-[13.5px] text-muted">{field[0] ? `${plural(field[0].decks, "deck")} · ${pct(field[0].share, 0)}` : ""}</p>
          </div>
        </div>
      </div>

      {decks.length === 0 ? (
        <p className="text-[15px] text-ink-2">No decks of this event are recorded on the site.</p>
      ) : (
        <>
          <Section
            id="field-h"
            title="Field by archetype"
            note={
              partial
                ? format === "oldschool" && event.source === "topdeck"
                  ? `The ${plural(decks.length, "player")} of ${event.players} who entered a list on TopDeck.gg, each matched to the archetype of the most alike tcdecks lists (TopDeck has no labels for these events), so this is part of the field, not all of it.`
                  : `The ${plural(decks.length, "deck")} reported, of ${event.players} players: usually the top finishers, so this is the top of the field, not all of it.`
                : `Share of the ${plural(decks.length, "deck")} recorded.`
            }
          >
            <ul className="mt-3 border-t border-line">
              {field.map((f) => (
                <li key={f.archetype ?? ""} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-b border-line py-1.5 text-[14.5px] md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto]">
                  <span className="flex min-w-0 items-center gap-2">
                    <ArchetypeSwatch name={f.archetype ?? "Unclassified"} />
                    <Link prefetch={false} href={archHref(f.archetype)} className="truncate font-semibold text-ink hover:underline">
                      {f.archetype ?? "Unclassified"}
                    </Link>
                  </span>
                  <span className="order-last col-span-2 block h-1.5 bg-sunken md:order-none md:col-span-1" aria-hidden="true">
                    <span className="block h-full bg-ink-2" style={{ width: `${((100 * f.decks) / top).toFixed(1)}%` }} />
                  </span>
                  <span className="num text-right text-[13.5px] text-ink-2">
                    <b className="text-ink">{f.decks}</b> · {pct(f.share, 0)}
                    {!league && f.bestText !== null && <span className="text-muted"> · best {placeLabel(f.bestText)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            id="standings-h"
            title={league ? "The 5-0 lists" : "Standings"}
            aside={
              compareHref && (
                <Link prefetch={false} href={compareHref} className="btn btn-sm">
                  Compare top lists
                </Link>
              )
            }
            headClassName="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2"
            note={`Open a deck for its list, prices and how it compares with its archetype.${event.source !== "topdeck" ? "" : format === "oldschool" ? " Placings as TopDeck.gg's standings give them; players without a list are left out." : " Placing and match record (wins–losses–draws) as TopDeck.gg's standings give them."}`}
          >
            <ol className="mt-3 border-t border-line">
              {decks.map((d) => (
                // The archetype link covers the row (DeckLink `stretch`): a tap anywhere on a standing opens the deck.
                <li key={d.id} className="relative grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-baseline gap-x-2 border-b border-line py-1.5 text-[14.5px]">
                  <span className="font-mono text-[12px] tracking-[0.04em] text-ink-2 uppercase">{placeShort(d.rank_text, event.name)}</span>
                  <span className="min-w-0 truncate">
                    <DeckLink id={d.lid !== null ? d.id : undefined} format={format} url={d.url} source={d.source} className="font-semibold text-ink hover:underline" stretch>
                      {d.archetype ?? "Unclassified"}
                    </DeckLink>
                    <span className="text-muted"> · {d.player || "Unknown player"}</span>
                    {d.wins !== null && d.losses !== null ? (
                      <span className="num text-[13px] text-muted">
                        {" "}
                        · {d.wins}–{d.losses}
                        {d.draws ? `–${d.draws}` : ""}
                      </span>
                    ) : null}
                  </span>
                  <span className="num text-right text-[13px] text-ink-2">
                    {d.cheapest !== null ? (
                      <>
                        {d.missing ? <Approx label="about " /> : null}
                        {money(d.cheapest, currency)}
                      </>
                    ) : (
                      <span className="text-muted" title="No card list">
                        –
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </Section>
          {event.source === "topdeck" && <TopDeckCredit className="-mt-8" />}
        </>
      )}
    </div>
  );
}
