// Rogue decks: results from the long tail of the metagame.
//
// An archetype counts as rogue in a range when it has under 1% of the field there, or it is the
// catch-all "Rogue" archetype, or the deck has no archetype at all. A rogue result is a top-8
// finish by such a deck at an event with at least N players (32 by default).
import { aidKey } from "./aggregate";
import type { Filters } from "./filters";
import { comparisonRange, shareChanges, type Change } from "./meta-overview";
import { archetypes, fieldCounts, topFinishes, type Archetype, type Finish } from "./queries";

export const ROGUE_SHARE = 0.01;
export const ROGUE_SIZES = [16, 32, 64] as const;
export const DEFAULT_ROGUE_SIZE = 32;

export interface RogueData {
  finishes: Finish[]; // rogue top-8s, newest first
  breakouts: { arch: Archetype; c: Change }[]; // tail archetypes climbing vs the previous range
  prevLabel: [string, string] | null;
}

export async function rogueData(f: Filters, first: string, size: number): Promise<RogueData> {
  const archs = await archetypes();
  const byId = new Map(archs.map((a) => [aidKey(a.id), a]));
  const counts = await fieldCounts(f, f.from, f.to);
  const total = counts.reduce((s, c) => s + c.n, 0);
  const by = new Map<string, number>();
  for (const c of counts) by.set(aidKey(c.aid), (by.get(aidKey(c.aid)) ?? 0) + c.n);
  const isRogue = (aid: number | null) =>
    aid === null || byId.get(aidKey(aid))?.name === "Rogue" || (total > 0 && (by.get(aidKey(aid)) ?? 0) / total < ROGUE_SHARE);

  const finishes = (await topFinishes(f, f.from, f.to, Math.max(size, f.minPlayers), f.currency ?? "eur")).filter((x) => isRogue(x.archetype_id));

  const prev = comparisonRange(f.from, f.to, first);
  let breakouts: RogueData["breakouts"] = [];
  if (prev) {
    const changes = shareChanges(await fieldCounts(f, prev[0], prev[1]), counts);
    breakouts = [...changes]
      .map(([k, c]) => ({ arch: byId.get(k), c }))
      .filter((x): x is { arch: Archetype; c: Change } => !!x.arch && x.arch.id !== null && x.arch.name !== "Rogue")
      .filter(({ c }) => c.a < ROGUE_SHARE && c.b > c.a && c.nB >= 10)
      .sort((x, y) => y.c.b - y.c.a - (x.c.b - x.c.a))
      .slice(0, 6);
  }
  return {
    finishes,
    breakouts,
    prevLabel: prev,
  };
}
