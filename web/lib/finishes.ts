// Finishes (a deck's placing at an event) in words, and summaries of a list of them. Pure;
// unit-tested in lib/__tests__/finishes.test.ts.
import { aidKey } from "./aggregate";
import type { Finish } from "./queries";

/** How many finishes, by how many archetypes (unclassified decks count as one), how many of them wins. */
export function finishSummary(finishes: Finish[]): { finishes: number; archetypes: number; wins: number } {
  return {
    finishes: finishes.length,
    archetypes: new Set(finishes.map((x) => aidKey(x.archetype_id))).size,
    wins: finishes.filter((x) => x.rank_high === 1).length,
  };
}

/**
 * MTGO leagues publish 5-0 lists, not standings: the source still numbers them 1–8 "of 16 players",
 * which means nothing. Paper leagues ("Lega Premodern …") have real standings and are not matched.
 */
export function isLeague(event: string | null | undefined): boolean {
  return !!event && /\bleague\b/i.test(event) && /\bmtgo\b/i.test(event);
}

/** A placing in a few characters: "1st", "Top 8", or "5-0" for an MTGO league list. */
export function placeShort(rank: string | null, event: string | null | undefined): string {
  return isLeague(event) ? "5-0" : placeLabel(rank);
}

/** A placing in words: "3rd of 64", or "5-0 in an MTGO league" (leagues have no standings). */
export function placeOf(rank: string | null, players: number | null | undefined, event: string | null | undefined): string {
  if (isLeague(event)) return "5-0 in an MTGO league";
  return players ? `${placeLabel(rank)} of ${players}` : placeLabel(rank);
}

/** "1" → "1st", "3-4" → "Top 4", "5-8" → "Top 8". */
export function placeLabel(rank: string | null): string {
  if (!rank) return "–";
  const ord = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
  const [a, b] = rank.split("-").map(Number);
  if (!Number.isFinite(a)) return rank;
  if (!b) return ord(a);
  if (a === 3 && b === 4) return "Top 4";
  if (a === 5 && b === 8) return "Top 8";
  return `${ord(a)}–${ord(b)}`;
}
