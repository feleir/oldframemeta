// Card names as the site compares them, in one place. Two strengths:
//   nameKey / NAME_KEY_SQL: the same card, spelled as people paste or type it: lower case, Æ as
//     "ae", curly apostrophes straight, surrounding spaces off. For exact matches (a pasted deck,
//     the card filter, the builder's lines), in JS and in SQL alike: keep the two side by side.
//   fold / foldName: loose, for search-as-you-type (lib/search.ts, lib/name-match.ts): accents,
//     apostrophes and punctuation off as well.
// Pure; unit-tested in lib/__tests__/card-names.test.ts (which checks the SQL against SQLite).
//
//   nameKey("Æther Flash")                              // "aether flash"
//   `WHERE ${NAME_KEY_SQL("c.name")} IN (SELECT value FROM json_each(?))`   // with nameKey'd values

/** What nameKey changes after lower-casing, in order. */
const KEY_SWAPS: [string, string][] = [
  ["æ", "ae"],
  ["’", "'"],
  ["‘", "'"],
];

/** A name as exact matches compare it: lower case, Æ as "ae", curly apostrophes straight, trimmed. */
export const nameKey = (name: string) => KEY_SWAPS.reduce((s, [a, b]) => s.replaceAll(a, b), name.toLowerCase()).trim();

/** nameKey in SQLite SQL via the `name_key` UDF registered in lib/db.ts (`col` is SQL, never a value). */
export const NAME_KEY_SQL = (col: string) => `name_key(${col})`;

/** Lower case, accents and apostrophes off, everything else but letters and digits a space (search). */
export function fold(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** fold with Æ read as "ae" ("Æther" reads "aether"): the card filter's suggestions. */
export const foldName = (s: string) => fold(s.replace(/æ/gi, "ae"));
