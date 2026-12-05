// The card filter's queries (lib/card-filter.ts; lib/queries.ts re-exports them): filter values to card
// keys, the lists playing (or not) a set of cards, and copies of cards per list.
import { cardNameIndex, perVersion, resolveIn, type CardNameIndex, type CardNameRow, type ResolvedCard, type VersionSlots } from "../card-name-index";
import { isRawKey, rawName, type Board } from "../cards";
import { all, allUncached, dataVersion } from "../db";
import { currentFormat } from "../mode";
import { processSingleton } from "../process-singleton";
import { CARD_KEY, cardNumbers, type Fragment, type Param } from "./sql";

export type { ResolvedCard } from "../card-name-index";

// --- the card filter (lib/card-filter.ts): several cards, with or without, all or any ----------

// Per format, its cards' names and oracle ids, read once per data version (lib/card-name-index.ts, by lib/db.ts's
// generation, which only ever moves forward).
const nameIndexes = processSingleton<VersionSlots<CardNameIndex>>("cardNameIndexes", () => new Map());

/** Card keys for filter values (card names, oracle ids or raw:Name), in the current format's cards table. */
export async function resolveCards(values: string[]): Promise<ResolvedCard[]> {
  if (!values.length) return [];
  const [fmt, { generation }] = await Promise.all([currentFormat(), dataVersion()]);
  // Uncached by lib/db.ts: the index holds the rows, and they would only push other results out of its cache.
  const index = await perVersion(nameIndexes, fmt, generation, async () =>
    cardNameIndex(await allUncached<CardNameRow>("SELECT oracle_id, name FROM cards ORDER BY oracle_id")),
  );
  return resolveIn(index, values);
}

/** The deck_cards condition for a set of card keys: the oracle index for oracle ids, raw names apart. */
function keyCondition(keys: string[]): { sql: string; params: Param[] } {
  const oids = keys.filter((k) => !isRawKey(k));
  const raws = keys.filter(isRawKey).map(rawName);
  const parts: string[] = [];
  const params: Param[] = [];
  if (oids.length) {
    parts.push("dc.oracle_id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify(oids));
  }
  if (raws.length) {
    parts.push("(dc.oracle_id IS NULL AND dc.raw_name IN (SELECT value FROM json_each(?)))");
    params.push(JSON.stringify(raws));
  }
  return { sql: parts.length ? `(${parts.join(" OR ")})` : "0", params };
}

export interface ListMatcher {
  active: boolean; // any card in the filter
  test: (lid: number | null) => boolean; // a list that matches (a deck without a list never does when active)
}

/** A card filter's terms: card keys with and without, all or any of the "with" ones, on a board or either. */
export interface CardTerms {
  withKeys: string[];
  withoutKeys: string[];
  match: "all" | "any";
  board: Board | null;
}

/**
 * A card filter as conditions on agg_decks rows `a` (via agg_deck_cards): `with`, the lists playing
 * the "with" cards (all or any; on `board` when set), and `without`, those playing any of the
 * "without" cards (either board), which the filter leaves out; each null when it has no cards. As listsMatching's
 * deck_cards query answers: a list counts each card once (COUNT(DISTINCT key) there), so "all" of a key named twice
 * is never met, and a key no list plays matches nothing.
 */
export async function cardTermsWhere(t: CardTerms): Promise<{ with: Fragment | null; without: Fragment | null }> {
  const n = await cardNumbers([...t.withKeys, ...t.withoutKeys]);
  const boardCond = t.board === "main" ? " AND dc.main_qty > 0" : t.board === "side" ? " AND dc.side_qty > 0" : "";
  let withFrag: Fragment | null = null;
  if (t.withKeys.length) {
    const twice = t.match === "all" && new Set(t.withKeys).size < t.withKeys.length;
    const withNums = [...new Set(t.withKeys.map((k) => n.get(k) ?? 0))];
    if (twice || (t.match === "all" && withNums.includes(0))) {
      withFrag = { sql: "0", params: [] };
    } else if (t.match === "any") {
      withFrag = {
        sql: `EXISTS (SELECT 1 FROM agg_deck_cards dc WHERE dc.lid = a.lid AND dc.n IN (SELECT value FROM json_each(?))${boardCond})`,
        params: [JSON.stringify(withNums)],
      };
    } else {
      withFrag = {
        sql: withNums.map(() => `EXISTS (SELECT 1 FROM agg_deck_cards dc WHERE dc.lid = a.lid AND dc.n = ?${boardCond})`).join(" AND "),
        params: withNums,
      };
    }
  }
  const withoutNums = [...new Set(t.withoutKeys.map((k) => n.get(k) ?? 0))];
  const withoutFrag: Fragment | null = t.withoutKeys.length
    ? { sql: "EXISTS (SELECT 1 FROM agg_deck_cards dc WHERE dc.lid = a.lid AND dc.n IN (SELECT value FROM json_each(?)))", params: [JSON.stringify(withoutNums)] }
    : null;
  return { with: withFrag, without: withoutFrag };
}

/**
 * Which card lists match a card filter: those playing the "with" cards (all of them, or any with
 * `match: any`; on `board` when set) and none of the "without" cards. Queries agg_deck_cards directly
 * via its (n, lid, main_qty, side_qty) index (using INTERSECT for `match = 'all'`) instead of scanning
 * agg_decks.
 */
export async function listsMatching(withKeys: string[], withoutKeys: string[], match: "all" | "any", board: Board | null): Promise<ListMatcher> {
  if (!withKeys.length && !withoutKeys.length) return { active: false, test: () => true };
  const n = await cardNumbers([...withKeys, ...withoutKeys]);
  const boardCond = board === "main" ? " AND main_qty > 0" : board === "side" ? " AND side_qty > 0" : "";

  const fetchWith = async (): Promise<number[] | null> => {
    if (!withKeys.length) return null;
    const twice = match === "all" && new Set(withKeys).size < withKeys.length;
    const withNums = [...new Set(withKeys.map((k) => n.get(k) ?? 0))];
    if (twice || (match === "all" && withNums.includes(0))) return [];
    if (match === "any") {
      const present = withNums.filter((x) => x !== 0);
      if (!present.length) return [];
      const rows = await all<{ lid: number }>(
        `SELECT DISTINCT lid FROM agg_deck_cards WHERE n IN (SELECT value FROM json_each(?))${boardCond}`,
        [JSON.stringify(present)],
      );
      return rows.map((r) => Number(r.lid));
    }
    const sql = withNums.map(() => `SELECT lid FROM agg_deck_cards WHERE n = ?${boardCond}`).join(" INTERSECT ");
    const rows = await all<{ lid: number }>(sql, withNums);
    return rows.map((r) => Number(r.lid));
  };

  const fetchWithout = async (): Promise<number[]> => {
    if (!withoutKeys.length) return [];
    const withoutNums = [...new Set(withoutKeys.map((k) => n.get(k) ?? 0))].filter((x) => x !== 0);
    if (!withoutNums.length) return [];
    const rows = await all<{ lid: number }>(
      "SELECT DISTINCT lid FROM agg_deck_cards WHERE n IN (SELECT value FROM json_each(?))",
      [JSON.stringify(withoutNums)],
    );
    return rows.map((r) => Number(r.lid));
  };

  const [yesLids, noLids] = await Promise.all([fetchWith(), fetchWithout()]);
  const yes = yesLids ? new Set(yesLids) : null;
  const no = new Set(noLids);
  return { active: true, test: (lid) => lid !== null && (yes === null || yes.has(lid)) && !no.has(lid) };
}

/** Copies of some cards (card keys) in some lists, per list, card and board: the deck search's "4× main · 2× side". */
export async function listCardCopies(lids: number[], keys: string[]): Promise<{ lid: number; key: string; board: Board; qty: number }[]> {
  if (!lids.length || !keys.length) return [];
  const k = keyCondition(keys);
  return all(
    `SELECT dc.deck_id AS lid, ${CARD_KEY} AS key, dc.board, SUM(dc.qty) AS qty FROM deck_cards dc
     WHERE dc.deck_id IN (SELECT value FROM json_each(?)) AND ${k.sql} GROUP BY 1, 2, 3`,
    [JSON.stringify(lids), ...k.params],
  );
}

