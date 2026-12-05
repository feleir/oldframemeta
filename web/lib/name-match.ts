// Forgiving card-name matching for the card filter's suggestions (components/CardCombobox.tsx) and its
// "Did you mean" link: exact, prefix, a word's start, every typed word starting a word, anywhere in
// the name, then a typo or two ("tradwind" finds Tradewind Rider). Pure and small enough to run on
// every keystroke over the ~1,200 names a page passes. Unit-tested in lib/__tests__/name-match.test.ts.
//
//   const index = nameIndex(names);          // once per list (folded names)
//   suggestNames(index, "tradewind", 8)       // ["Tradewind Rider", …], best first
//
// Within a tier the names keep their given order, which callers make the most played first.
import { foldName } from "./card-names";

export interface NameIndex {
  names: string[];
  folded: string[];
  starts: number[][]; // per name, where its words start in the folded name
}

/** Where the words of a folded name start. */
export function wordStarts(n: string): number[] {
  const out = [0];
  for (let i = 1; i < n.length; i++) if (n[i - 1] === " ") out.push(i);
  return out;
}

export function nameIndex(names: string[]): NameIndex {
  const folded = names.map(foldName);
  return { names, folded, starts: folded.map(wordStarts) };
}

/**
 * The fewest edits (insert, delete, change, swap two neighbours) that turn `q` into some prefix of
 * `s` starting at `from`: a typo count that does not charge for the part of the name not typed yet.
 * Stops early once every way is over `max` (returns max + 1).
 */
export function prefixDistance(q: string, s: string, from = 0, max = 2): number {
  const m = q.length;
  const n = Math.min(s.length - from, m + max);
  if (n < 0) return max + 1;
  // rows[i][j]: edits between q[0..i) and s[from..from+j)
  let prev2: number[] = [];
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= n; j++) {
      const cost = q[i - 1] === s[from + j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && q[i - 1] === s[from + j - 2] && q[i - 2] === s[from + j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      row.push(v);
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return Math.min(...prev);
}

/** Typos allowed for a query of this length: none under 4 letters, 1 up to 6, 2 beyond. */
const typos = (len: number) => (len < 4 ? 0 : len <= 6 ? 1 : 2);

/**
 * How well `name` (folded, with its word starts) matches the folded query: 0 exact, 1 prefix, 2 a
 * word's start (or every query word starting a word), 3 anywhere, 3 + typos up to `max`; lower is
 * better, null for no match.
 */
export function nameRank(n: string, starts: number[], q: string, max = typos(q.length)): number | null {
  if (!q) return null;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (starts.some((i) => n.startsWith(q, i))) return 2;
  const words = q.split(" ");
  if (words.length > 1 && words.every((w) => starts.some((i) => n.startsWith(w, i)))) return 2;
  if (n.includes(q)) return 3;
  if (!max) return null;
  let best = max + 1;
  for (const i of starts) {
    best = Math.min(best, prefixDistance(q, n, i, max));
    if (best === 1) break;
  }
  return best <= max ? 3 + best : null;
}

/** The names matching `query`, best first (then in the given order), at most `limit`. */
export function suggestNames(index: NameIndex, query: string, limit = 8): string[] {
  const q = foldName(query).slice(0, 40);
  if (!q) return [];
  const tiers: string[][] = [[], [], [], [], [], []];
  for (let k = 0; k < index.names.length; k++) {
    const r = nameRank(index.folded[k], index.starts[k], q);
    if (r !== null) tiers[r].push(index.names[k]);
  }
  return tiers.flat().slice(0, limit);
}

/** The one name a typed value most likely means, or null (none close enough, or it is one already). */
export function closestName(index: NameIndex, value: string): string | null {
  const q = foldName(value);
  const best = suggestNames(index, value, 1)[0];
  return best && foldName(best) !== q ? best : null;
}
