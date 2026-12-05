// Old School rule-set prices and printings (lib/rulesets.ts holds the rules): per card, the set codes of its printings
// (the 93/94 card pool) and one copy's price under each price policy, all in EUR from Cardmarket:
//   originals    the cheapest printing in the 93/94 sets plus Summer Magic (Swedish: lib/rulesets.ts setsAllowed);
//   reprints     the cheapest original-frame printing without Collectors' Edition (card_prices.cheapest_price, as today);
//   reprints_ce  the same with CE/IE (card_prices.ce_cheapest_price), when the data has the column.
//
//   const cards = await rulesetCards(oracleIds);   // Map oracle id → { sets, originals, reprints, reprints_ce, … }
//
// One query per list (`json_each` arrays), cached by lib/db.ts like every query (ids sorted, so any order hits the same
// entry), on card_rules: metasql works every Old School card out at the load (scraper/metasql.py card_rules_sql; prices and
// printings change with loads only). The originals use the same price rule as scraper/cards.py update_card_prices:
// trend when it is at least half the lowest listing (metasql TREND_OK), else the lowest listing; a printing with a trend
// before one without; never an unlisted one; equal prices to the lowest set code, then product. The price rows come
// from the working store's Cardmarket rows, which have every printing of the guide.
import { all } from "../db";
import type { PolicyPrices } from "../rulesets";

export interface RulesetCard extends PolicyPrices {
  oracle_id: string;
  name: string;
  sets: string[]; // set codes of its paper printings
  originals_product: number | null; // Cardmarket product of that cheapest 93/94 printing (lib/currency.ts productUrl)
  originals_set: string | null; // its set name
}

/** Printings and policy prices of the given cards (Old School schema). Unknown ids are left out. */
export async function rulesetCards(ids: (string | null | undefined)[]): Promise<Map<string, RulesetCard>> {
  const keys = [...new Set(ids.filter((x): x is string => !!x && !x.startsWith("raw:")))].sort();
  if (!keys.length) return new Map();
  // metasql's (scraper/metasql.py card_rules_sql: the query this replaced, over every Old School card, at the load; the
  // query itself is the parity test's, lib/__tests__/helpers/raw-queries.ts rulesetCards).
  const rows = await all<Omit<RulesetCard, "sets"> & { sets: string | string[] | null }>(
    `SELECT oracle_id, name, sets, originals, originals_product, originals_set, reprints, reprints_ce FROM card_rules
     WHERE oracle_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(keys)],
  );
  return new Map(
    rows.map((r) => [
      r.oracle_id,
      { ...r, sets: typeof r.sets === "string" ? (JSON.parse(r.sets) as string[]) : (r.sets ?? []) },
    ]),
  );
}
