// The deck builder's data for one archetype under the page filters (lib/builder.ts ArchData): card
// rates of main deck and sideboard, land counts, coloured sources and curve per list, the median
// list price, the typical list, the field's non-basic land hosers and (Old School) X-points.
// GET /api/build?arch=burn&from=2026-08&to=2026-10[&minPlayers=&platform=&top8=1&region=&rules=]&format=…&cur=…
// The page always sends `format` and `cur` (proxy.ts reads them before any cookie), so the URL alone
// decides the answer and the browser (or a CDN) can keep it; the data changes with the weekly load.
import { limitRequest } from "@/lib/api-limits";
import { DATA_MODES, jsonCached, modeCache, unavailable } from "@/lib/api-response";
import { buildData } from "@/lib/builder-queries";
import { parseFilters } from "@/lib/filters";
import { currentCE, currentCurrency, currentFormat } from "@/lib/mode";
import { archetypeBySlug, dataMonths } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = limitRequest("build", req); // 429 past the per-address budget (lib/api-limits.ts)
  if (limited) return limited;
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  try {
    const cache = modeCache(req, DATA_MODES);
    const [fmt, cur, ce, months] = await Promise.all([currentFormat(), currentCurrency(), currentCE(), dataMonths()]);
    const arch = await archetypeBySlug((sp.arch ?? "").slice(0, 80));
    if (!arch || arch.id === null) return jsonCached({ error: "unknown archetype" }, cache, 404);
    const f = parseFilters(sp, months.first, months.last, fmt, cur);
    return jsonCached(await buildData({ ...arch, id: arch.id }, f, fmt, cur, ce), cache);
  } catch (err) {
    return unavailable("build data", err);
  }
}
