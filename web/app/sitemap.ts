// /sitemap.xml: the pages of both formats, every archetype with decks in each, and the most played
// cards (200 in Premodern, 100 in Old School), and the Events list. Deck and event pages and Over time stay out
// (app/robots.ts HEAVY).
// Old School URLs carry `?format=oldschool` (proxy.ts picks the schema from it); Premodern is the default.
// Archetype and card pages are kept in memory once rendered (lib/page-cache.ts), and a crawler asking
// for one not in the cache while the database is busy gets a 503 with Retry-After.
import type { MetadataRoute } from "next";
import { FORMATS, profile, type GameFormat } from "@/lib/formats";
import { archetypesWithDecks, mostPlayedCardNames } from "@/lib/queries";
import { archetypePath, cardPath, formatQuery, inFormat } from "@/lib/routes";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

/** Card pages listed per format. */
const CARDS: Record<GameFormat, number> = { premodern: 200, oldschool: 100 };

// Pages with data in each format (lib/formats.ts says which have Budget, X-points and Regions);
// Start here, Methodology and About are the same page in both, listed once.
const pages = (f: GameFormat): string[] => {
  const p = profile(f);
  return [
    "/",
    "/archetypes",
    "/cards",
    "/rogue",
    "/events",
    "/bans",
    ...(p.budget ? ["/budget"] : []),
    ...(p.xpoints ? ["/xpoints"] : []),
    ...(p.regions ? ["/regions"] : []),
    // Matchups where the format has round pairings (TopDeck.gg's paper events); its filtered views stay out (app/robots.ts "/*?").
    ...(p.matchups ? ["/matchups"] : []),
    ...(f === "premodern" ? ["/guide", "/methodology", "/about"] : []),
  ];
};

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const out: MetadataRoute.Sitemap = [];
  for (const { key } of FORMATS) {
    for (const p of pages(key)) out.push({ url: `${SITE_URL}${inFormat(p, key)}` });
    // A format missing from the database (one schema loaded) still lists its plain pages.
    const [archs, cards] = await Promise.all([archetypesWithDecks(key).catch(() => []), mostPlayedCardNames(key, CARDS[key]).catch(() => [])]);
    for (const a of archs) out.push({ url: `${SITE_URL}${archetypePath(a.slug, formatQuery(key))}` });
    for (const name of cards) out.push({ url: `${SITE_URL}${cardPath(name, key)}` });
  }
  return out;
}
