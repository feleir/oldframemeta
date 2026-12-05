// "What the field sides in against it" (the archetype page): the sideboard cards aimed at what an
// archetype is (its colours, artifacts, enchantments, graveyard, creatures, non-basic lands) and how
// many of the other archetypes' lists play them. The hosers are a hand-kept list (lib/hosers.json); the
// traits come from the archetype's own lists. Pure; unit-tested in lib/__tests__/hate.test.ts. The
// counts are lib/queries.ts hoserUse. This is what the field brings, not how the matches went.
import { isBasic } from "./cards";
import hosersJson from "./hosers.json" with { type: "json" };

export type HateTag = "blue" | "red" | "white" | "black" | "green" | "artifacts" | "enchantments" | "graveyard" | "creatures" | "nonbasic";

/**
 * The hosers per tag, hand-kept in lib/hosers.json: scraper/metasql.py reads the same file to build agg_hosers (each
 * hoser's lists per archetype and month, lib/queries hoserUseByArchetype), so the two never disagree on a card. The
 * non-basic land hate has the land destruction lands: Wasteland is the field's commonest answer to non-basics, and the
 * builder's Mana check counts it with these (lib/builder-queries.ts), so the archetype page and the builder agree.
 */
export const HOSERS: Record<HateTag, { label: string; cards: string[] }> = hosersJson;

/** Cards whose lists lean on the graveyard (one in half the archetype's lists marks it). */
export const GRAVEYARD_CARDS = [
  "Survival of the Fittest",
  "Reanimate",
  "Exhume",
  "Animate Dead",
  "Recurring Nightmare",
  "Living Death",
  "Patriarch's Bidding",
  "Wonder",
  "Anger",
  "Deep Analysis",
  "Roar of the Wurm",
  "Basking Rootwalla",
  "Arrogant Wurm",
  "Life from the Loam",
  "Squee, Goblin Nabob",
  "Genesis",
  "Volrath's Stronghold",
  "Krosan Reclamation",
  "Replenish",
];

/** Copies per list (share of lists × copies when played) that make a deck "an artifact deck" and so on. */
export const TRAIT_COPIES = { artifacts: 6, enchantments: 6, creatures: 14, nonbasic: 5 };

export interface MainCard {
  name: string;
  type_line: string | null;
  pct: number; // share of the archetype's lists main-decking it (0..1)
  avg: number; // copies when played
}

/** What the archetype is, as the hosers see it: its colours ("UR"), then the card-type traits. */
export function hateTags(colors: string, main: MainCard[]): HateTag[] {
  const copies = (test: (t: string) => boolean) => main.filter((c) => test(c.type_line ?? "")).reduce((s, c) => s + c.pct * c.avg, 0);
  const tags: HateTag[] = [];
  const colorTag: Record<string, HateTag> = { U: "blue", R: "red", W: "white", B: "black", G: "green" };
  for (const c of "WUBRG") if (colors.includes(c)) tags.push(colorTag[c]);
  if (copies((t) => /\bArtifact\b/.test(t)) >= TRAIT_COPIES.artifacts) tags.push("artifacts");
  if (copies((t) => /\bEnchantment\b/.test(t)) >= TRAIT_COPIES.enchantments) tags.push("enchantments");
  if (main.some((c) => c.pct >= 0.5 && GRAVEYARD_CARDS.includes(c.name))) tags.push("graveyard");
  if (copies((t) => /\bCreature\b/.test(t)) >= TRAIT_COPIES.creatures) tags.push("creatures");
  if (copies((t) => /\bLand\b/.test(t) && !isBasic(t)) >= TRAIT_COPIES.nonbasic) tags.push("nonbasic");
  return tags;
}

/** One row of lib/queries.ts hoserUse: lists of the other archetypes playing a hoser (`name` null: any hoser of the tag). */
export interface HoserUse {
  tag: HoserTag;
  name: string | null;
  side: number; // lists with it in the sideboard
  main: number; // lists with it in the main deck
  any: number; // lists with it in either
}

export interface HateRow {
  tag: HateTag;
  label: string;
  any: number; // share of the other lists with one of the tag's cards, main or side (0..1)
  /** Per card, shares of the other lists (any: main or side), most played first; cards under HATE_MIN_SHARE left out. */
  cards: { name: string; side: number; main: number; any: number }[];
}

/** A card in fewer of the other lists than this (under half a percent, "0%" once rounded) is no row of the panel. */
export const HATE_MIN_SHARE = 0.005;

/**
 * The panel's rows for `tags`, from the counts and the other archetypes' lists in the range (`lists`); tags no list
 * answers drop out, and so do cards that round to 0% (HATE_MIN_SHARE): "Blood Moon 0%" explains nothing.
 */
export function hateRows(tags: HateTag[], uses: HoserUse[], lists: number): HateRow[] {
  if (!lists) return [];
  return tags
    .map((tag) => {
      const any = uses.find((u) => u.tag === tag && u.name === null);
      const cards = uses
        .filter((u) => u.tag === tag && u.name !== null)
        .map((u) => ({ name: u.name!, side: u.side / lists, main: u.main / lists, any: u.any / lists }))
        .filter((c) => c.any >= HATE_MIN_SHARE)
        .sort((a, b) => b.any - a.any || b.side + b.main - (a.side + a.main) || a.name.localeCompare(b.name));
      return { tag, label: HOSERS[tag].label, any: any ? any.any / lists : 0, cards };
    })
    .filter((r) => r.any > 0)
    .sort((a, b) => b.any - a.any);
}

/** A hoser's tag in the counts (the land destruction lands count under "nonbasic"). */
export type HoserTag = HateTag;
/** Land destruction lands: part of the non-basic land hate (HOSERS.nonbasic), for the page and the builder's Mana check. */
export const LAND_DESTRUCTION = ["Wasteland", "Strip Mine"];

/** Every hoser as (tag, card name) pairs: what lib/queries hoserUseByArchetype counts once per range, for every page. */
export const ALL_HOSERS: { tag: HoserTag; name: string }[] = (Object.keys(HOSERS) as HateTag[]).flatMap((tag) => HOSERS[tag].cards.map((name) => ({ tag, name })));

/** One archetype's row of lib/queries hoserUseByArchetype: its lists in the range, and per hoser (and per tag, `name` null) its lists playing it. */
export interface ArchetypeHoserUse {
  aid: number | null;
  lists: number;
  uses: HoserUse[];
}

/**
 * The hosers in the lists of every archetype but `aid` (lib/queries hoserUse), from per-archetype counts: each list
 * belongs to one archetype, so the other archetypes' counts add up, "any of the tag" included. Only the tags asked for.
 */
export function hoserUseExcept(rows: ArchetypeHoserUse[], aid: number | null, tags?: HoserTag[]): { lists: number; uses: HoserUse[] } {
  const keep = tags ? new Set<string>(tags) : null;
  const by = new Map<string, HoserUse>();
  let lists = 0;
  for (const r of rows) {
    if (r.aid === aid) continue;
    lists += r.lists;
    for (const u of r.uses) {
      if (keep && !keep.has(u.tag)) continue;
      const k = `${u.tag}\u0000${u.name ?? ""}`;
      const e = by.get(k) ?? { tag: u.tag, name: u.name, side: 0, main: 0, any: 0 };
      e.side += u.side;
      e.main += u.main;
      e.any += u.any;
      by.set(k, e);
    }
  }
  return { lists, uses: [...by.values()] };
}
