// The price rows of archetypes' typical lists under the page filters (lib/archetype-prices.ts packLists), for the
// Budget page's "€X more to finish" (components/budget/CollectionPrices.tsx), which asks only when the visitor has
// cards in Your cards or ticked as owned: one request for every archetype the page shows (up to MAX_ARCHETYPES).
// GET /api/archetype-prices?arch=burn,the-deck&from=2026-08&to=2026-10[&minPlayers=&platform=&top8=1&region=&rules=]&format=…&cur=…[&ce=]
// The page always sends `format` and `cur` (and `ce` where the format offers it): the URL alone decides the
// answer, so the browser (or a CDN) can keep it (lib/api-response.ts modeCache); the data changes with the weekly load.
import { limitRequest } from "@/lib/api-limits";
import { DATA_MODES, jsonCached, modeCache, unavailable } from "@/lib/api-response";
import { packLists, packRows, type PackedRow } from "@/lib/archetype-prices";
import { MAX_PRICE_ARCHETYPES, priceSlugs } from "@/lib/collection-prices";
import { parseFilters } from "@/lib/filters";
import { currentCurrency, currentFormat } from "@/lib/mode";
import { archetypeBySlug, dataMonths, deckCards, typicalList } from "@/lib/queries";

export const dynamic = "force-dynamic";

/** Archetypes worked out at once (each is two cached queries). */
const PARALLEL = 6;

export async function GET(req: Request) {
  const limited = limitRequest("archetypePrices", req); // 429 past the per-address budget (lib/api-limits.ts)
  if (limited) return limited;
  const url = new URL(req.url);
  const slugs = priceSlugs(url.searchParams.getAll("arch"));
  if (slugs === null) return Response.json({ error: `at most ${MAX_PRICE_ARCHETYPES} archetypes` }, { status: 400, headers: { "cache-control": "no-store" } });
  const sp = Object.fromEntries(url.searchParams);
  const cache = modeCache(req, DATA_MODES);
  try {
    const [fmt, cur, months] = await Promise.all([currentFormat(), currentCurrency(), dataMonths()]);
    const f = parseFilters(sp, months.first, months.last, fmt, cur);
    const one = async (slug: string): Promise<PackedRow[] | null> => {
      const arch = await archetypeBySlug(slug);
      if (!arch || arch.id === null) return null;
      const id = await typicalList(arch.id, f, f.from, f.to);
      return id === null ? null : packRows(await deckCards(id, cur));
    };
    const lists: [string, PackedRow[] | null][] = [];
    for (let i = 0; i < slugs.length; i += PARALLEL) {
      const part = slugs.slice(i, i + PARALLEL);
      const rows = await Promise.all(part.map(one));
      part.forEach((s, j) => lists.push([s, rows[j]]));
    }
    return jsonCached(packLists(lists), cache);
  } catch (err) {
    return unavailable("archetype prices", err, { cards: [], lists: {} });
  }
}
