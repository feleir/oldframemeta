// The site's pages for the header search (lib/site-search.ts): "budget", "how to play", "ban list" open the page
// that answers them rather than "No card or archetype called …". Each page has its words: its title and what people
// type for it. Every page of the navigation (components/site/nav.ts NAV) is here, in the formats that have it
// (lib/__tests__/search-pages.test.ts checks). Pure.
import type { GameFormat } from "./formats";
import { FORMAT_PROFILES } from "./formats";
import { fold } from "./card-names";
import { matchRank } from "./search";

export interface PageHit {
  title: string;
  path: string; // without the format: the caller adds it (lib/routes.ts inFormat)
  hint: string;
}

interface SitePage extends PageHit {
  words: string[];
  only?: (f: GameFormat) => boolean; // the formats that have it (default: both)
}

const p = FORMAT_PROFILES;

export const SITE_PAGES: SitePage[] = [
  { title: "Meta overview", path: "/", hint: "What is winning now", words: ["meta", "metagame", "overview", "home", "winning", "top decks", "best deck"] },
  { title: "Over time", path: "/trends", hint: "How the meta moved", words: ["trends", "over time", "history", "rising", "falling"] },
  { title: "Matchups", path: "/matchups", hint: "How the top archetypes fare against each other", words: ["matchups", "matchup", "win rate", "vs"], only: (f) => p[f].matchups },
  { title: "Regions", path: "/regions", hint: "The meta country by country", words: ["regions", "countries", "country", "local meta"], only: (f) => p[f].regions },
  { title: "Ban watch", path: "/bans", hint: "Ban-list changes and what is on top now", words: ["bans", "ban list", "banned", "banlist", "ban watch", "restricted"] },
  { title: "Archetypes", path: "/archetypes", hint: "Every deck type", words: ["archetypes", "decks", "deck types", "all decks"] },
  { title: "Rogue", path: "/rogue", hint: "Off-meta decks that placed", words: ["rogue", "off-meta", "brew", "brews", "spicy"] },
  { title: "Deck search", path: "/decks", hint: "Find decks that play the cards you name", words: ["deck search", "find decks", "lists", "decklists", "search decks"] },
  { title: "Events", path: "/events", hint: "Recent tournaments, their winners and fields", words: ["events", "tournaments", "results", "standings", "winners"] },
  { title: "Cards", path: "/cards", hint: "Where a card is played, its price", words: ["cards", "card list", "most played cards", "staples"] },
  { title: "X-points", path: "/xpoints", hint: "Where X-point decks spend their 10 points", words: ["x-points", "xpoints", "points", "points list"], only: (f) => p[f].xpoints },
  { title: "Budget", path: "/budget", hint: "Decks that win and fit what you spend", words: ["budget", "cheap", "cheapest", "price", "afford", "cost"] },
  { title: "Deck builder", path: "/build", hint: "Edit a list and check it against the lists that place", words: ["deck builder", "builder", "build", "build a deck", "my decks"] },
  { title: "Start here", path: "/guide", hint: "New to the format? How to pick a first deck", words: ["start here", "guide", "new", "beginner", "how to play", "learn", "first deck", "rules"] },
  { title: "Methodology", path: "/methodology", hint: "How the numbers are made", words: ["methodology", "how it works", "data", "sources", "classification"] },
  { title: "About", path: "/about", hint: "What this site is, suggestions", words: ["about", "contact", "suggestion", "feedback"] },
];

/** The pages of `format` whose title or words match `query` (at least 2 characters), best match first. */
export function searchPages(query: string, format: GameFormat, limit = 3): PageHit[] {
  const q = fold(query.trim());
  if (q.length < 2) return [];
  return SITE_PAGES.filter((pg) => !pg.only || pg.only(format))
    .flatMap((pg, order) => {
      const ranks = [pg.title, ...pg.words].map((w) => matchRank(w, q)).filter((r): r is number => r !== null);
      // A word that only contains the query ("rice" in "price") is no answer: prefix or word-start matches only.
      const rank = ranks.length ? Math.min(...ranks) : null;
      return rank !== null && rank <= 2 ? [{ pg, rank, order }] : [];
    })
    .sort((a, b) => a.rank - b.rank || a.order - b.order)
    .slice(0, limit)
    .map(({ pg }) => ({ title: pg.title, path: pg.path, hint: pg.hint }));
}
