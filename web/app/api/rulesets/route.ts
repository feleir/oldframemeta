// Old School rule-set data for a list of cards (the builder's RuleSetCheck): per oracle id the set codes of its
// printings and one copy's price under each price policy (lib/queries/rulesets.ts), plus the X-points list.
// GET /api/rulesets?id=<oracle id>&id=…&format=oldschool. Cacheable: the same ids give the same answer until the next
// data load. Other formats answer an empty list (the rule sets are Old School's).
import { limitRequest } from "@/lib/api-limits";
import { jsonCached, modeCache, unavailable } from "@/lib/api-response";
import { MAX_LINES } from "@/lib/builder";
import { currentFormat } from "@/lib/mode";
import { pointsList } from "@/lib/oldschool";
import { rulesetCards } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = limitRequest("rulesets", req); // 429 past the per-address budget (lib/api-limits.ts)
  if (limited) return limited;
  const ids = new URL(req.url).searchParams
    .getAll("id")
    .map((n) => n.slice(0, 40))
    .slice(0, MAX_LINES);
  try {
    const cache = modeCache(req, ["format"]); // the URL names the format, or no shared cache keeps it
    if ((await currentFormat()) !== "oldschool") return jsonCached({ cards: [], points: {} }, cache);
    const [cards, points] = await Promise.all([rulesetCards(ids), pointsList()]);
    return jsonCached({
      cards: [...cards.values()].map((c) => ({ oracle_id: c.oracle_id, sets: c.sets, originals: c.originals, reprints: c.reprints, reprints_ce: c.reprints_ce })),
      points: Object.fromEntries(points.map((p) => [p.card, Number(p.points)])),
    }, cache);
  } catch (err) {
    return unavailable("rulesets", err, { cards: [], points: {} });
  }
}
