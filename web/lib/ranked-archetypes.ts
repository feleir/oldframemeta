// The archetypes of a range ranked by share, as the home page and /archetypes list them: the meta of
// the range (buildMeta), each archetype's change against the range before (shareChanges) and its
// extras (median list, colours, signature card). The queries are independent and run together
// (cold starts are frequent on a machine that stops when idle); the join is lib/meta-overview.ts
// rankArchetypes, unit-tested.
import "server-only";
import { buildMeta, type Meta } from "./aggregate";
import type { Filters } from "./filters";
import { monthsBetween } from "./filters";
import type { Currency } from "./currency";
import { comparisonRange, rankArchetypes, shareChanges, type Change, type RankedArchetype } from "./meta-overview";
import { archetypeExtrasIn, archetypes, fieldCounts, type MonthCount } from "./queries";

export interface RankedArchetypes {
  meta: Meta; // its rows include the unclassified decks (arch.id null)
  cur: MonthCount[]; // the range's counts
  prev: [string, string] | null; // the range the changes are against (comparisonRange)
  rows: RankedArchetype[]; // classified archetypes, most played first
}

/** The range's archetypes ranked by share, with their change since the previous range and their extras. */
export async function rankedArchetypes(f: Filters, first: string, currency: Currency, colorRule: "inclusion" | "copies"): Promise<RankedArchetypes> {
  const prev = comparisonRange(f.from, f.to, first);
  const [archs, cur, prevCounts, extras] = await Promise.all([
    archetypes(),
    fieldCounts(f, f.from, f.to),
    prev ? fieldCounts(f, prev[0], prev[1]) : null,
    archetypeExtrasIn(f, f.from, f.to, currency, colorRule),
  ]);
  const meta = buildMeta(cur, monthsBetween(f.from, f.to), archs, []);
  const changes = prevCounts ? shareChanges(prevCounts, cur) : new Map<string, Change>();
  return { meta, cur, prev, rows: rankArchetypes(meta, changes, extras) };
}
