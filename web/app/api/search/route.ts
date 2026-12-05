// Card and archetype search across both formats, for the header search box (components/site/SiteSearch.tsx).
// GET /api/search?q=bolt&format=oldschool → { cards: CardHit[], archetypes: ArchetypeHit[] } (lib/search.ts).
// `format` only orders the results (the current format first); both formats are always searched.
import { limitRequest } from "@/lib/api-limits";
import { jsonCached, modeCache, unavailable } from "@/lib/api-response";
import { asFormat } from "@/lib/formats";
import { siteSearch } from "@/lib/site-search";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = limitRequest("search", req); // 429 past the per-address budget (lib/api-limits.ts)
  if (limited) return limited;
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").slice(0, 80);
  const format = asFormat(url.searchParams.get("format") ?? req.headers.get("x-format"));
  try {
    return jsonCached(await siteSearch(q, format), modeCache(req, ["format"], "public, max-age=300"));
  } catch (err) {
    return unavailable("search", err, { cards: [], archetypes: [] });
  }
}
