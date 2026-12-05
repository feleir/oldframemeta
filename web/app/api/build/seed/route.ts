// What the deck builder offers a list started from one card (/build?card=<name>; lib/builder-queries.ts
// seedData): the archetypes playing the card (most lists first, to compare with another), the cards
// main-decked beside it ("Played alongside", lib/queries.ts coPlayed) and those that go with it beyond its
// archetypes ("Beyond its archetype", coPlayedInArchetypes), with their details for one-tap adds.
// GET /api/build/seed?id=<oracle id>&from=…&to=…[&minPlayers=&platform=&top8=1&region=&rules=]&format=…&cur=…
// The page sends format and currency, so the URL alone decides the answer (cacheable until the next load).
import { limitRequest } from "@/lib/api-limits";
import { DATA_CACHE, DATA_MODES, jsonCached, modeCache, unavailable } from "@/lib/api-response";
import { seedData } from "@/lib/builder-queries";
import { parseFilters } from "@/lib/filters";
import { currentCurrency, currentFormat } from "@/lib/mode";
import { dataMonths } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = limitRequest("build", req); // 429 past the per-address budget (lib/api-limits.ts)
  if (limited) return limited;
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const id = (sp.id ?? "").slice(0, 40);
  if (!/^[0-9a-f-]{36}$/.test(id)) return jsonCached({ error: "unknown card" }, DATA_CACHE, 404);
  try {
    const [fmt, cur, months] = await Promise.all([currentFormat(), currentCurrency(), dataMonths()]);
    const f = parseFilters(sp, months.first, months.last, fmt, cur);
    const data = await seedData(id, f, fmt, cur);
    const cache = modeCache(req, DATA_MODES);
    return data ? jsonCached(data, cache) : jsonCached({ error: "unknown card" }, cache, 404);
  } catch (err) {
    return unavailable("build seed", err);
  }
}
