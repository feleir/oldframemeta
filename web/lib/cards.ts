// What every page means by a card: its key, its board and whether it is a basic land. Pure and tiny, so both
// server and client code import it; unit-tested in lib/__tests__/cards.test.ts.
//
//   cardKeyOf({ oracle_id: null, name: "Made Up" })   // "raw:Made Up": a name no card matched
//   isBasic("Basic Snow Land — Island")               // true: Ice Age snow basics are basics too
//   `WHERE ${NOT_BASIC_SQL}`                          // the same test in SQL, on `c` (cards)
//
// Basic lands only track a deck's colours, so comparisons, trends and shortfalls leave them out;
// one test here keeps every page agreeing on which cards those are.

/** A deck's two boards. */
export type Board = "main" | "side";

/** Basic land by type line: "Basic Land — Mountain", "Basic Snow Land — Forest". */
export const isBasic = (typeLine: string | null | undefined) => /^Basic\b/.test(typeLine ?? "");

const BASIC_NAMES = new Set(["Plains", "Island", "Swamp", "Mountain", "Forest"]);

/** Basic land by name, for rows that carry no type line: "Island", "Snow-Covered Island". */
export const isBasicName = (name: string) => BASIC_NAMES.has(name.replace(/^Snow-Covered /, ""));

/** isBasic in SQL, negated: a WHERE condition on the joined cards table `c` (unmatched names count as not basic). */
export const NOT_BASIC_SQL = "COALESCE(c.type_line, '') NOT LIKE 'Basic %'";

const RAW = "raw:";

/** The key of a name no card matched: "raw:" and the name as written (it has no card page, price or type line). */
export const rawKey = (name: string) => `${RAW}${name}`;

/** The card key the site uses everywhere: the oracle id, else rawKey(name) (lib/queries.ts CARD_KEY in SQL). */
export const cardKeyOf = (c: { oracle_id: string | null; name: string }) => c.oracle_id ?? rawKey(c.name);

/** A key of a name no card matched. */
export const isRawKey = (key: string) => key.startsWith(RAW);

/** The name of a raw key ("raw:Made Up" → "Made Up"); any other key comes back as it is. */
export const rawName = (key: string) => (isRawKey(key) ? key.slice(RAW.length) : key);
