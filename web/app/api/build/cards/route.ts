// Card details for the deck builder (lib/builder.ts CardData): price in the request currency, mana
// cost, mana value, type, image and legality in the format, for cards added from the search or read
// from a shared link. GET /api/build/cards?n=Lightning+Bolt&n=Fireblast&format=…&cur=… (names; oracle
// ids as `id=`). Cacheable: the same names give the same answer until the next data load. `elsewhere`: of the names
// the format's cards lack, those the other format's have (nameKey → the name there; lib/builder-queries.ts
// knownElsewhere), so the builder says "not legal in Premodern" for Chain Lightning instead of "check the spelling".
import { limitRequest } from "@/lib/api-limits";
import { DATA_MODES, jsonCached, modeCache, unavailable } from "@/lib/api-response";
import { buildCards, knownElsewhere, MAX_LOOKUP } from "@/lib/builder-queries";
import { nameKey } from "@/lib/card-names";
import { currentCurrency, currentFormat } from "@/lib/mode";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = limitRequest("buildCards", req); // 429 past the per-address budget (lib/api-limits.ts)
  if (limited) return limited;
  const sp = new URL(req.url).searchParams;
  const names = sp
    .getAll("n")
    .map((n) => n.slice(0, 141))
    .slice(0, MAX_LOOKUP);
  const ids = sp
    .getAll("id")
    .map((n) => n.slice(0, 40))
    .slice(0, MAX_LOOKUP);
  try {
    const [fmt, cur] = await Promise.all([currentFormat(), currentCurrency()]);
    const cards = await buildCards(ids, names, fmt, cur);
    const found = new Set(cards.flatMap((c) => [nameKey(c.name), nameKey(c.name.split(" // ")[0])]));
    const elsewhere = await knownElsewhere(
      names.filter((n) => !found.has(nameKey(n))),
      fmt,
    );
    return jsonCached({ cards, elsewhere: Object.fromEntries(elsewhere) }, modeCache(req, DATA_MODES));
  } catch (err) {
    return unavailable("build cards", err, { cards: [], elsewhere: {} });
  }
}
