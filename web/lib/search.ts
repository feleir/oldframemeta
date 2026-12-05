// Card and archetype search across both formats (the header search, /api/search and the /cards
// page's search form). Pure: the caller passes each format's searchable cards (lib/queries.ts
// searchableCards) and archetypes; this matches, merges a card's formats into one hit and ranks.
// Unit-tested in lib/__tests__/search.test.ts.
import { fold } from "./card-names";
import { formatLabel, type GameFormat } from "./formats";
import { nameRank, wordStarts } from "./name-match";
import { slugify } from "./slug";

export interface FormatCard {
  oracle_id: string;
  name: string;
  mana_cost: string | null;
  type_line: string | null;
  image_small: string | null;
  legality: string | null;
  lists: number; // lists playing it over the last 12 months
  of: number; // field lists over those months
}

export interface CardUse {
  format: GameFormat;
  legality: string | null;
  share: number; // lists playing it ÷ field lists, last 12 months (0..1)
  lists: number;
}

export interface CardHit {
  oracle_id: string;
  name: string;
  slug: string;
  mana_cost: string | null;
  type_line: string | null;
  image_small: string | null;
  formats: CardUse[]; // in the order of the formats passed in
}

export interface ArchetypeHit {
  name: string;
  slug: string;
  format: GameFormat;
}

/**
 * 0 exact, 1 prefix, 2 a word starts with the query (or every query word starts a word, in any
 * order: "bolt light"), 3 contains it; null: no match. lib/name-match.ts nameRank without typos:
 * the header search folds with `fold`, which keeps Æ apart (lib/card-names.ts), as it always has.
 */
export function matchRank(name: string, q: string): number | null {
  const n = fold(name);
  return nameRank(n, wordStarts(n), q, 0);
}

/**
 * Cards matching `query` in any of the formats, one hit per card with its use in each format: an exact name
 * first, then cards played in some format before cards played in none, then the best match, the most played
 * (highest share in any format) and the name. Unplayed cards go down since 18 Nov 2026: "goblins" listed
 * Marsh Goblins and Scarwood Goblins ("Old School unplayed") above anything anyone plays.
 */
export function searchCards(query: string, byFormat: [GameFormat, FormatCard[]][], limit = 8): CardHit[] {
  const q = fold(query);
  if (q.length < 2 && !/^\d$/.test(q)) return [];
  const hits = new Map<string, CardHit & { rank: number; best: number }>();
  for (const [format, cards] of byFormat) {
    for (const c of cards) {
      const rank = matchRank(c.name, q);
      if (rank === null) continue;
      const share = c.of ? c.lists / c.of : 0;
      const h = hits.get(c.oracle_id) ?? {
        oracle_id: c.oracle_id,
        name: c.name,
        slug: slugify(c.name),
        mana_cost: c.mana_cost,
        type_line: c.type_line,
        image_small: c.image_small,
        formats: [],
        rank,
        best: 0,
      };
      h.formats.push({ format, legality: c.legality, share, lists: c.lists });
      h.best = Math.max(h.best, share);
      h.image_small ??= c.image_small;
      hits.set(c.oracle_id, h);
    }
  }
  return [...hits.values()]
    .sort(
      (a, b) =>
        Number(b.rank === 0) - Number(a.rank === 0) ||
        Number(b.best > 0) - Number(a.best > 0) ||
        a.rank - b.rank ||
        b.best - a.best ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit)
    .map((h): CardHit => ({ oracle_id: h.oracle_id, name: h.name, slug: h.slug, mana_cost: h.mana_cost, type_line: h.type_line, image_small: h.image_small, formats: h.formats }));
}

/** Archetypes matching `query`, best match first, then by name; the current format's first on a tie. */
export function searchArchetypes(query: string, byFormat: [GameFormat, { name: string; slug: string }[]][], limit = 5): ArchetypeHit[] {
  const q = fold(query);
  if (q.length < 2) return [];
  const out: (ArchetypeHit & { rank: number; order: number })[] = [];
  byFormat.forEach(([format, archs], order) => {
    for (const a of archs) {
      const rank = matchRank(a.name, q);
      if (rank !== null) out.push({ name: a.name, slug: a.slug, format, rank, order });
    }
  });
  return out
    .sort((a, b) => a.rank - b.rank || a.order - b.order || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((h): ArchetypeHit => ({ name: h.name, slug: h.slug, format: h.format }));
}

export interface EventHit {
  id: number;
  name: string;
  date: string;
  country: string | null;
  players: number | null;
}

/**
 * Tournaments of the format matching `query` by name (or by country: "uk", "italy"), best match first, then the newest:
 * an organiser looking for their event, a player for last week's results. From lib/queries.ts eventIndex.
 */
export function searchEvents(query: string, events: EventHit[], limit = 5): EventHit[] {
  const q = fold(query);
  if (q.length < 2) return [];
  const out: { e: EventHit; rank: number }[] = [];
  for (const e of events) {
    const byName = matchRank(e.name, q);
    const byCountry = e.country !== null && fold(e.country).startsWith(q) ? 2 : null;
    const rank = byName === null ? byCountry : byCountry === null ? byName : Math.min(byName, byCountry);
    if (rank !== null) out.push({ e, rank });
  }
  return out
    .sort((a, b) => a.rank - b.rank || b.e.date.localeCompare(a.e.date) || b.e.id - a.e.id)
    .slice(0, limit)
    .map(({ e }) => ({ id: e.id, name: e.name, date: e.date, country: e.country, players: e.players }));
}

/**
 * Whether archetypes go above cards in the results: the best archetype's name is the query or starts with it, and
 * matches at least as well as the best card ("goblins": the Goblins archetype, not Goblins of the Flarg first).
 */
export function archetypesFirst(query: string, cards: CardHit[], archetypes: ArchetypeHit[]): boolean {
  const q = fold(query);
  const a = archetypes.length ? matchRank(archetypes[0].name, q) : null;
  if (a === null || a > 1) return false;
  const c = cards.length ? matchRank(cards[0].name, q) : null;
  return c === null || a <= c;
}

const pctText = (x: number) => (x === 0 ? "0%" : x < 0.01 ? "<1%" : `${Math.round(100 * x)}%`);

/**
 * "31% of lists", "banned", "unplayed", "not legal": a card's use in one format (search rows). `of` names the
 * lists the share is of where a row could be read otherwise: the builder's search says "4% of all Premodern
 * lists", the whole field, beside rows and checks that count the archetype's own lists ("37 of 273").
 */
export function playLabel(u: CardUse, of = "lists"): string {
  if (u.legality === "banned") return "banned";
  if (u.lists > 0) return `${pctText(u.share)} of ${of}${u.legality === "restricted" ? " · restricted" : ""}`;
  if (u.legality === "restricted") return "restricted · unplayed";
  if (u.legality === "legal") return "unplayed";
  return "not legal";
}


/** The builder search's wording: "4% of all Premodern lists" (the field, not the archetype being built). */
export const fieldPlayLabel = (u: CardUse): string => playLabel(u, `all ${formatLabel(u.format)} lists`);
