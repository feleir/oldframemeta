// Search over both formats for the header search (/api/search) and the /cards page: each
// format's searchable cards and archetypes with decks, current format first (lib/search.ts ranks); the site's pages
// (lib/search-pages.ts) and the current format's tournaments (lib/queries.ts eventIndex, cached until the next load).
import { availableFormats } from "./db";
import type { GameFormat } from "./formats";
import { archetypesWithDecks, eventIndex, searchableCards } from "./queries";
import { archetypesFirst, searchArchetypes, searchCards, searchEvents, type ArchetypeHit, type CardHit, type EventHit } from "./search";
import { searchPages, type PageHit } from "./search-pages";

export interface SiteSearchResult {
  cards: CardHit[];
  archetypes: ArchetypeHit[];
  archetypesFirst: boolean; // list the archetypes above the cards (an archetype is named: lib/search.ts)
  pages: PageHit[];
  events: EventHit[]; // the current format's
}

export async function siteSearch(q: string, current: GameFormat, given: { cards?: number; archetypes?: number; events?: number } = {}): Promise<SiteSearchResult> {
  const limits = { cards: 8, archetypes: 5, events: 5, ...given };
  const formats = (await availableFormats()).slice().sort((a, b) => (a === current ? -1 : b === current ? 1 : 0));
  const [cards, archs, events] = await Promise.all([
    Promise.all(formats.map(async (f) => [f, await searchableCards(f)] as [GameFormat, Awaited<ReturnType<typeof searchableCards>>])),
    Promise.all(formats.map(async (f) => [f, await archetypesWithDecks(f)] as [GameFormat, { name: string; slug: string }[]])),
    // The request's format's tournaments (eventIndex reads the request's schema, as /events does).
    eventIndex(current).catch(() => []),
  ]);
  const found = { cards: searchCards(q, cards, limits.cards), archetypes: searchArchetypes(q, archs, limits.archetypes) };
  return {
    ...found,
    archetypesFirst: archetypesFirst(q, found.cards, found.archetypes),
    pages: searchPages(q, current),
    events: searchEvents(
      q,
      events.flatMap((e) => (e.name ? [{ id: e.id, name: e.name, date: e.date, country: e.country, players: e.players }] : [])),
      limits.events,
    ),
  };
}
