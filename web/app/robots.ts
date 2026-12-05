// /robots.txt. Every page may be crawled, but not its filter combinations: each page links to many
// query-string variants (range, platform, currency, sort, card…), every one an uncached server render,
// and crawlers following them kept the CPU near 90% the day the domain went live. The sitemap lists
// the real pages; Old School pages are the `?format=oldschool` variants, which stay allowed (the
// longer Allow rule wins over the Disallow for crawlers that support wildcards). proxy.ts also sends a
// canonical Link header on every filtered view.
// Deck pages (thousands of ids) and Over time stay kept from crawlers (12 Nov 2026: crawled in bulk,
// the heavy pages kept the CPU-starved database busy and the site stopped answering); their Old School
// variants are disallowed by longer rules, which win over the Old School Allow. Archetype and card pages
// are crawlable again since 16 Nov 2026 at their plain URLs: they are kept in memory once rendered
// (lib/page-cache.ts), the sitemap names the ones worth crawling, and while the database is busy a
// crawler asking for a page not in the cache gets a 503 with Retry-After.
// Events (17 Nov 2026): the list (/events, one cached index; its pages and filters are query strings, so
// "/*?" keeps them out) is crawlable and in the sitemap; the event pages (/events/<id>, one per tournament,
// thousands, each rendering its standings with list prices) are kept out like the deck pages, which they
// resemble in number and cost: a bulk crawl of them is what took the site down on 12 Nov.
// Matchups (17 Nov 2026): one page at its plain URL, in the sitemap; its filter views are query strings ("/*?"), and
// share links keep only the filter bar's bounded values (lib/share-links.ts), like the other filtered sections.
// Dynamic so SITE_URL is read at run time.
import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

/** Prefixes of the pages kept from crawlers (also left out of the sitemap). */
export const HEAVY = ["/decks/", "/events/", "/trends"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/*?format=oldschool$"],
      disallow: [
        "/*?",
        "/api/",
        ...HEAVY.flatMap((p) => [p, `${p}${p.endsWith("/") ? "*" : ""}?format=oldschool$`]),
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
