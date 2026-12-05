// The deck builder's next steps (app/build, the Checks panel's Flex, Sideboard and Swaps tabs, and a blank
// start from one card): what the archetype's lists play that this list does not, what their sideboards
// bring against the most played archetypes, what the lists without a dear card play instead. Pure, both
// halves: the server shapes (swapData, fieldArchetypes, archColours) run in lib/builder-queries.ts on the
// per-archetype JSON of /api/build, the rest runs in the browser on each edit (components/build/useAdvice.ts).
// Unit-tested in lib/__tests__/builder-advice.test.ts.
//
// Honest wording, as everywhere on the site: these are placings and card lists, not match results. Each
// figure is "N of M lists"; the sideboard grid is coverage (which of the hand-kept hosers of lib/hate.ts
// aimed at an archetype the lists sideboard), never a matchup or a win rate.
// A value import one way only: lib/builder.ts takes nothing but types from this module, so there is no cycle at run time.
import { ownedTally, stillNeeded, type CardData } from "./builder";
import { nameKey } from "./card-names";
import { isBasic, rawName, type Board } from "./cards";
import { groupBy } from "./collections";
import { hateRows, hateTags, HOSERS, type HateRow, type HateTag, type HoserUse, type MainCard } from "./hate";
import { COLOURS, isLand, needs, sources, type Colour } from "./mana";
import { isSignificant } from "./stats";
import { CORE_SHARE, MIN_LISTS, UNUSUAL_SHARE } from "./thresholds";

/** The parts of lib/builder.ts's Line and CardData these functions read (structural, so the two modules do not import each other). */
interface LineLike {
  key: string;
  name: string;
  board: Board;
  qty: number;
}
interface CardLike {
  key: string;
  name: string;
  type_line: string | null;
  mana_cost: string | null;
  price: number | null;
  legality: string | null;
}
interface RateLike {
  key: string;
  lists: number;
  copies: number;
}

const usualOf = (r: { lists: number; copies: number }) => Math.max(1, Math.round(r.copies / Math.max(1, r.lists)));
const inBoard = (lines: LineLike[], board: Board) => new Map(lines.filter((l) => l.board === board && l.qty > 0).map((l) => [l.key, l.qty]));

// --- what /api/build sends (built on the server) ---------------------------------------------------

/** A cheaper card the lists without `key` play: lists of those playing it, lists with `key` playing it, its usual copies there. */
export interface SwapAlt {
  key: string;
  lists: number; // of the lists without the dear card
  withLists: number; // of the lists with it
  usual: number; // copies in the lists without the dear card that play it
}

/** One dear main-deck card of the archetype: how many of its lists play it, and what the others play instead. */
export interface SwapData {
  key: string;
  with: number;
  without: number;
  alts: SwapAlt[];
}

/**
 * Lists on each side of a dear card before the comparison says anything: the site's minimum (lib/thresholds.ts).
 * With 3 lists without Phyrexian Dreadnought, or Old School's few lists without Black Lotus (Wrath of God "instead"),
 * the "alternatives" were whatever those few lists happened to play.
 */
export const SWAP_MIN_LISTS = MIN_LISTS;
/** An alternative is over-represented by this many points of the lists without the card against those with it. */
export const SWAP_MIN_POINTS = 0.2;
/** The archetype's dearest main-deck cards (one copy) the comparison is made for. */
export const SWAP_CARDS = 40;

/**
 * For the archetype's dearest main-deck cards (SWAP_CARDS by the price of a copy, basics left out): the
 * cheaper cards over-represented in its lists that do not main-deck the card against the lists that do
 * (SWAP_MIN_POINTS or more and beyond chance, at most `top`), lands for a land and spells for a spell, as a
 * card takes the place of one of its kind. `rows`: main-deck copies per list and card (one row each).
 */
export function swapData(
  rows: { lid: number; key: string; qty: number }[],
  cards: Map<string, { price: number | null; type_line: string | null }>,
  top = 3,
): SwapData[] {
  const lists = [...groupBy(rows, (r) => r.lid, (r) => r).values()].map((ls) => new Map(ls.map((r) => [r.key, r.qty])));
  const price = (k: string) => cards.get(k)?.price ?? null;
  const basic = (k: string) => isBasic(cards.get(k)?.type_line);
  const land = (k: string) => isLand({ type_line: cards.get(k)?.type_line ?? null });
  const keys = [...new Set(rows.map((r) => r.key))];
  const dear = keys
    .filter((k) => !basic(k) && (price(k) ?? 0) > 0)
    .sort((a, b) => price(b)! - price(a)! || a.localeCompare(b))
    .slice(0, SWAP_CARDS);
  const out: SwapData[] = [];
  for (const c of dear) {
    const withC = lists.filter((l) => l.has(c));
    const without = lists.filter((l) => !l.has(c));
    if (withC.length < SWAP_MIN_LISTS || without.length < SWAP_MIN_LISTS) {
      out.push({ key: c, with: withC.length, without: without.length, alts: [] });
      continue;
    }
    const count = (ls: Map<string, number>[]) => {
      const by = new Map<string, { lists: number; copies: number }>();
      for (const l of ls)
        for (const [k, q] of l) {
          const e = by.get(k) ?? { lists: 0, copies: 0 };
          e.lists++;
          e.copies += q;
          by.set(k, e);
        }
      return by;
    };
    const a = count(without);
    const b = count(withC);
    const pc = price(c)!;
    const alts = [...a]
      .filter(([k, e]) => k !== c && !basic(k) && land(k) === land(c) && e.lists >= 2 && (price(k) ?? Infinity) < pc)
      .map(([k, e]) => ({ k, e, delta: e.lists / without.length - (b.get(k)?.lists ?? 0) / withC.length }))
      .filter((x) => x.delta >= SWAP_MIN_POINTS && isSignificant(b.get(x.k)?.lists ?? 0, withC.length, x.e.lists, without.length))
      .sort((x, y) => y.delta - x.delta || y.e.lists - x.e.lists || x.k.localeCompare(y.k))
      .slice(0, top)
      .map(({ k, e }) => ({ key: k, lists: e.lists, withLists: b.get(k)?.lists ?? 0, usual: usualOf(e) }));
    out.push({ key: c, with: withC.length, without: without.length, alts });
  }
  return out;
}

/** One of the most played archetypes in the range, and what it is as the hosers see it (lib/hate.ts hateTags). */
export interface FieldArch {
  slug: string;
  name: string;
  decks: number; // its field decks in the range
  share: number; // of the field's decks (0..1)
  lists: number; // its card lists (the tags' base)
  tags: HateTag[];
}

/** The `top` archetypes with the most field decks in the counts, the archetype `self` and unclassified decks left out. */
export function fieldArchetypes(
  counts: { aid: number | null; n: number }[],
  self: number,
  archs: { id: number | null; slug: string; name: string }[],
  top = 6,
): { total: number; top: { id: number; slug: string; name: string; decks: number; share: number }[] } {
  const by = new Map<number, number>();
  let total = 0;
  for (const c of counts) {
    total += c.n;
    if (c.aid !== null && c.aid !== self) by.set(c.aid, (by.get(c.aid) ?? 0) + c.n);
  }
  const named = new Map(archs.filter((a) => a.id !== null).map((a) => [a.id!, a]));
  const ranked = [...by]
    .filter(([id]) => named.has(id))
    .sort((x, y) => y[1] - x[1] || named.get(x[0])!.name.localeCompare(named.get(y[0])!.name))
    .slice(0, top)
    .map(([id, n]) => ({ id, slug: named.get(id)!.slug, name: named.get(id)!.name, decks: n, share: total ? n / total : 0 }));
  return { total, top: ranked };
}

const COLOUR_RE = /\{([^}]*)\}/g;
/** The colours a mana cost asks for ("{1}{R}{R}" → "R"; hybrid and Phyrexian symbols count each colour they name). */
export function costColours(cost: string | null): string {
  const s = new Set<string>();
  for (const m of (cost ?? "").matchAll(COLOUR_RE)) for (const ch of m[1]) if ("WUBRG".includes(ch)) s.add(ch);
  return [..."WUBRG"].filter((c) => s.has(c)).join("");
}

/**
 * Whether a mana cost can be paid from these colours (a string of WUBRG letters): every coloured symbol needs one of
 * its colours; a hybrid symbol any of its halves ("{W/U}"); a Phyrexian one ("{R/P}") or a "{2/W}" can be paid otherwise.
 */
export function castableWith(cost: string | null, colours: string): boolean {
  for (const m of (cost ?? "").matchAll(COLOUR_RE)) {
    const parts = m[1].split("/");
    if (!parts.some((p) => "WUBRG".includes(p) && p.length === 1)) continue; // generic, colourless, X, snow
    if (parts.some((p) => p === "P" || /^\d+$/.test(p))) continue;
    if (!parts.some((p) => colours.includes(p))) return false;
  }
  return true;
}

/** The colours a cost asks for that `colours` does not make ("R" for Red Elemental Blast in a white-blue deck); "" when castable. */
export function missingColours(cost: string | null, colours: string): string {
  return castableWith(cost, colours) ? "" : [...costColours(cost)].filter((c) => !colours.includes(c)).join("");
}

/** The main deck's lines with what is known of each card, as lib/mana.ts reads them. */
const mainCards = (lines: LineLike[], cards: Map<string, CardLike>) =>
  lines
    .filter((l) => l.board === "main" && l.qty > 0)
    .map((l) => ({ key: l.key, name: cards.get(l.key)?.name ?? l.name, type_line: cards.get(l.key)?.type_line ?? null, mana_cost: cards.get(l.key)?.mana_cost ?? null, qty: l.qty }));

/**
 * The colours a list can make: its main deck's sources as the Mana check counts them (lib/mana.ts sources: lands and
 * mana creatures, a fetch land for both its colours). "" while the main deck has no source of any colour.
 */
export function deckColours(lines: LineLike[], cards: Map<string, CardLike>): string {
  const by = sources(mainCards(lines, cards)).by;
  return COLOURS.filter((c) => by[c] > 0).join("");
}

/**
 * An archetype's colours from its main-deck card rates (the mana costs of its non-land cards):
 * "inclusion" (Premodern) the colours of cards in 40%+ of its lists, "copies" (Old School, where one
 * restricted card is splashed) colours with 4+ copies per list. lib/meta-overview.ts archetypeExtras, on mana costs.
 */
export function archColours(rates: (RateLike & { type_line: string | null; mana_cost: string | null })[], total: number, rule: "inclusion" | "copies"): string {
  if (!total) return "";
  const weight = new Map<string, number>();
  for (const r of rates) {
    if (/\bLand\b/.test(r.type_line ?? "")) continue;
    const w = rule === "copies" ? r.copies / total : r.lists / total >= 0.4 ? 4 : 0;
    for (const c of costColours(r.mana_cost)) weight.set(c, (weight.get(c) ?? 0) + w);
  }
  return [..."WUBRG"].filter((c) => (weight.get(c) ?? 0) >= 4).join("");
}

/** The hate tags of an archetype from its main-deck card rates (lib/hate.ts hateTags, colours by archColours). */
export function archTags(rates: (RateLike & { name: string; type_line: string | null; mana_cost: string | null })[], total: number, rule: "inclusion" | "copies"): HateTag[] {
  const main: MainCard[] = rates.map((r) => ({ name: r.name, type_line: r.type_line, pct: total ? r.lists / total : 0, avg: r.copies / Math.max(1, r.lists) }));
  return hateTags(archColours(rates, total, rule), main);
}

// --- in the browser, on each edit -------------------------------------------------------------------

export interface FlexSlot {
  key: string;
  name: string;
  type_line: string | null;
  lists: number;
  share: number;
  usual: number;
  rising: boolean; // picked up in the last 4 weeks (lib/recent.ts)
}

/**
 * Flex slots: the main-deck cards the archetype's lists vary on (in UNUSUAL_SHARE to CORE_SHARE of them)
 * that this main deck does not play, most played first; basics and `dismissed` keys left out.
 */
export function flexSlots(
  lines: LineLike[],
  data: { lists: number; main: RateLike[]; rising: string[] | null },
  cards: Map<string, CardLike>,
  dismissed: Set<string> = new Set(),
): FlexSlot[] {
  const total = data.lists;
  if (!total) return [];
  const here = inBoard(lines, "main");
  const rising = new Set(data.rising ?? []);
  return data.main
    .filter((r) => r.lists / total >= UNUSUAL_SHARE && r.lists / total < CORE_SHARE)
    .filter((r) => !here.has(r.key) && !dismissed.has(r.key) && !isBasic(cards.get(r.key)?.type_line))
    .map((r) => ({
      key: r.key,
      name: cards.get(r.key)?.name ?? rawName(r.key),
      type_line: cards.get(r.key)?.type_line ?? null,
      lists: r.lists,
      share: r.lists / total,
      usual: usualOf(r),
      rising: rising.has(r.key),
    }))
    .sort((a, b) => b.lists - a.lists || a.name.localeCompare(b.name));
}

export interface PlanCard {
  key: string | null; // null: a hoser none of the archetype's lists sideboards (shown only when this list has it)
  name: string;
  lists: number; // the archetype's lists sideboarding it
  usual: number;
  here: number; // copies in this list's sideboard
  offColour: string; // colours its cost asks for that this list makes no source of ("R"); "" when it can be cast
}

export interface PlanRow {
  arch: FieldArch;
  aimed: string[]; // the labels of the hosers' tags ("Blue hate", "Artifact removal")
  cards: PlanCard[];
  offColour: string[]; // hosers the lists sideboard that this list cannot cast: left out, named
}

/**
 * The sideboard plan's grid: per archetype of `field`, the hosers aimed at what it is (lib/hate.ts HOSERS for
 * its tags) that the archetype's lists sideboard (lists, usual copies) or that this list's sideboard holds.
 * A hoser whose cost asks for a colour this list makes no source of (deckColours: Red Elemental Blast in a
 * white-blue Landstill) is left out and named in `offColour`; one already in this sideboard stays, flagged and
 * last. While the main deck has no coloured source yet, nothing is left out.
 */
export function sideboardPlan(
  lines: LineLike[],
  data: { side: RateLike[]; field: { archetypes: FieldArch[] } },
  cards: Map<string, CardLike>,
  perArch = 6,
): PlanRow[] {
  const side = inBoard(lines, "side");
  const rateByName = new Map<string, RateLike>();
  for (const r of data.side) rateByName.set(nameKey(cards.get(r.key)?.name ?? rawName(r.key)), r);
  const hereByName = new Map<string, { qty: number; key: string }>();
  for (const l of lines)
    if (l.board === "side" && l.qty > 0) hereByName.set(nameKey(l.name), { qty: (hereByName.get(nameKey(l.name))?.qty ?? 0) + l.qty, key: l.key });
  const colours = deckColours(lines, cards);
  const off = (key: string | undefined) => (colours && key ? missingColours(cards.get(key)?.mana_cost ?? null, colours) : "");
  return data.field.archetypes.map((arch) => {
    const names = [...new Set(arch.tags.flatMap((t) => HOSERS[t].cards))];
    const all = names
      .map((name): PlanCard => {
        const r = rateByName.get(nameKey(name));
        const mine = hereByName.get(nameKey(name));
        const here = r ? (side.get(r.key) ?? 0) : (mine?.qty ?? 0);
        const offColour = off(r?.key ?? mine?.key);
        return { key: r?.key ?? null, name: r ? (cards.get(r.key)?.name ?? name) : name, lists: r?.lists ?? 0, usual: r ? usualOf(r) : 0, here, offColour };
      })
      .filter((c) => c.lists > 0 || c.here > 0);
    const rows = all
      .filter((c) => !c.offColour || c.here > 0)
      .sort((a, b) => Number(!!a.offColour) - Number(!!b.offColour) || b.lists - a.lists || b.here - a.here || a.name.localeCompare(b.name))
      .slice(0, perArch);
    const offColour = all
      .filter((c) => c.offColour && !c.here)
      .sort((a, b) => b.lists - a.lists || a.name.localeCompare(b.name))
      .map((c) => c.name);
    return { arch, aimed: arch.tags.map((t) => HOSERS[t].label), cards: rows, offColour };
  });
}

/**
 * What the field sides in against this list: its own hate tags (colours with 4+ copies of non-land cards
 * asking for them, then the card-type traits of lib/hate.ts on its main deck) against the other archetypes'
 * hoser use under the filters (lib/hate.ts hateRows).
 */
export function listHate(lines: LineLike[], cards: Map<string, CardLike>, fieldHate: { lists: number; uses: HoserUse[] }): { tags: HateTag[]; rows: HateRow[] } {
  const main = lines.filter((l) => l.board === "main" && l.qty > 0);
  const weight = new Map<string, number>();
  for (const l of main) {
    const c = cards.get(l.key);
    if (!c || isLand(c)) continue;
    for (const col of costColours(c.mana_cost)) weight.set(col, (weight.get(col) ?? 0) + l.qty);
  }
  const colours = [..."WUBRG"].filter((c) => (weight.get(c) ?? 0) >= 4).join("");
  const tags = hateTags(
    colours,
    main.map((l) => ({ name: cards.get(l.key)?.name ?? l.name, type_line: cards.get(l.key)?.type_line ?? null, pct: 1, avg: l.qty })),
  );
  return { tags, rows: hateRows(tags, fieldHate.uses, fieldHate.lists) };
}

export interface SwapIdea {
  key: string;
  name: string;
  qty: number;
  price: number;
  cost: number; // qty × price
  with: number; // the archetype's lists main-decking it
  without: number;
  thin: boolean; // fewer than MIN_LISTS lists without it: a hint
  alts: SwapAltIdea[];
}

/** A colour the main deck's spells ask for whose sources a swap lowers ("R sources 22 → 18"). */
export interface SourceDrop {
  colour: Colour;
  from: number;
  to: number;
}

export interface SwapAltIdea {
  key: string;
  name: string;
  price: number;
  lists: number;
  withLists: number;
  usual: number;
  owned: boolean; // ticked "I own this": costs nothing more to buy
  saving: number; // what the swap cuts from "still to buy": the dear copies' price, less the alternative's unless owned
  drops: SourceDrop[];
}

/**
 * Cards never offered a swap: Power and the fast mana built like it. They are what a deck is built around, not a
 * card to trade down from (Old School: "Black Lotus → Wrath of God" came out of the lists without the Lotus).
 * Every card the format restricts is left out too, by its legality.
 */
export const NEVER_SWAP = new Set([
  "Black Lotus",
  "Mox Pearl",
  "Mox Sapphire",
  "Mox Jet",
  "Mox Ruby",
  "Mox Emerald",
  "Mox Diamond",
  "Chrome Mox",
  "Mana Crypt",
  "Ancestral Recall",
  "Time Walk",
  "Timetwister",
]);

/** What cheaperSwaps left out of the dearest lines, for the tab to say so. */
export interface SwapSkips {
  owned: number; // lines ticked "I own this"
  kept: string[]; // restricted cards and Power (NEVER_SWAP)
}

/**
 * Cheaper swaps for the main deck's `top` dearest lines still to buy (copies × price; basics, lines ticked as
 * `owned`, restricted cards and NEVER_SWAP left out): the cheaper cards the archetype's lists without the card play
 * more than those with it (swapData), priced, with what swapping the same number of copies cuts from "still to buy"
 * (an alternative already owned costs nothing). An alternative is not offered when it is already in the main deck,
 * banned, not legal or of unknown legality in the format, restricted (for more than one copy), or an unusual pick by the Staples check (in under UNUSUAL_SHARE of all the
 * archetype's lists: Goblin Vandal "instead of" Price of Progress). Each one says which needed colours' sources it
 * lowers. The lines come most cut first (their best alternative's saving), then those without an alternative.
 */
export function cheaperSwaps(
  lines: LineLike[],
  cards: Map<string, CardLike>,
  data: { lists: number; main: RateLike[]; swaps: SwapData[] },
  owned: Set<string> = new Set(),
  top = 5,
): { ideas: SwapIdea[]; skipped: SwapSkips } {
  const here = inBoard(lines, "main");
  const swaps = new Map(data.swaps.map((s) => [s.key, s]));
  const rate = new Map(data.main.map((r) => [r.key, r]));
  const unusual = (k: string) => data.lists > 0 && (rate.get(k)?.lists ?? 0) / data.lists < UNUSUAL_SHARE;
  const main = mainCards(lines, cards);
  const before = sources(main).by;
  const needed = needs(main).map((n) => n.colour);
  const dropsOf = (from: string, to: string): SourceDrop[] => {
    const t = cards.get(to);
    const after = sources(main.map((c) => (c.key === from ? { ...c, name: t?.name ?? rawName(to), type_line: t?.type_line ?? null } : c))).by;
    return needed.filter((c) => after[c] < before[c]).map((colour) => ({ colour, from: before[colour], to: after[colour] }));
  };
  const pricedLines = lines.filter((l) => {
    const c = cards.get(l.key);
    return l.board === "main" && l.qty > 0 && c && c.price !== null && c.price > 0 && !isBasic(c.type_line);
  });
  // The main-deck copies still to buy, as the Price check and the shops' lists count them (lib/builder.ts stillNeeded).
  const toBuy = new Map(stillNeeded(pricedLines, owned).map((n) => [nameKey(n.name), n.qty]));
  const priced = [...here]
    .map(([key, qty]) => ({ key, qty, c: cards.get(key) }))
    .filter((x) => x.c && x.c.price !== null && x.c.price > 0 && !isBasic(x.c.type_line));
  const buying = priced.flatMap((x) => {
    const n = toBuy.get(nameKey(lines.find((l) => l.key === x.key && l.board === "main")!.name)) ?? 0;
    return n > 0 ? [{ ...x, qty: n }] : [];
  });
  const kept = (c: CardLike) => c.legality === "restricted" || NEVER_SWAP.has(c.name);
  const skipped: SwapSkips = {
    owned: ownedTally(pricedLines, owned).owned,
    kept: buying.filter((x) => kept(x.c!)).map((x) => x.c!.name),
  };
  const ideas = buying
    .filter((x) => !kept(x.c!))
    .sort((a, b) => b.qty * b.c!.price! - a.qty * a.c!.price! || a.c!.name.localeCompare(b.c!.name))
    .slice(0, top)
    .map(({ key, qty, c }): SwapIdea => {
      const s = swaps.get(key);
      const withN = s?.with ?? rate.get(key)?.lists ?? 0;
      const without = s?.without ?? Math.max(0, data.lists - withN);
      const cost = qty * c!.price!;
      const alts = (s?.alts ?? [])
        .filter((a) => {
          const ac = cards.get(a.key);
          // Only a card the format allows at these copies: legal, or restricted for a one-copy swap (never banned or not legal).
          const allowed = ac?.legality === "legal" || (ac?.legality === "restricted" && qty === 1);
          return !here.has(a.key) && ac?.price != null && allowed && !NEVER_SWAP.has(ac.name) && !unusual(a.key);
        })
        .map((a): SwapAltIdea => {
          const p = cards.get(a.key)!.price!;
          const own = owned.has(a.key);
          return { ...a, name: cards.get(a.key)?.name ?? rawName(a.key), price: p, owned: own, saving: cost - (own ? 0 : qty * p), drops: dropsOf(key, a.key) };
        })
        .filter((a) => a.saving > 0)
        .sort((x, y) => y.saving - x.saving || y.lists - x.lists || x.name.localeCompare(y.name));
      return { key, name: c!.name, qty, price: c!.price!, cost, with: withN, without, thin: without < MIN_LISTS, alts };
    })
    .sort((a, b) => (b.alts[0]?.saving ?? -1) - (a.alts[0]?.saving ?? -1) || b.cost - a.cost);
  return { ideas, skipped };
}

// --- a blank start from one card (/build?card=<name>) -------------------------------------------------

/** What a list started from one card is offered (/api/build/seed): the archetypes playing it, and the cards played beside it. */
export interface SeedData {
  card: CardData;
  archetypes: { slug: string; name: string; playing: number; main: number; side: number; lists: number }[]; // seedOrder: main-deck share first
  alongside: { key: string; name: string; with: number; lists: number }[]; // lib/queries.ts coPlayed: main deck beside it, of its lists
  beyond: { key: string; name: string; with: number; lists: number; expected: number }[]; // coPlayedInArchetypes: beyond its archetypes
  cards: CardData[]; // the details of every card offered (price, type, legality)
}


/** The copies a new list starts with: 4, one when the format restricts it. */
export function seedCopies(card: { legality: string | null; type_line: string | null }): number {
  return card.legality === "restricted" ? 1 : 4;
}

/**
 * The named archetypes playing a card, in the order a list started from it picks its comparison: first those that
 * main-deck it, by the share of their lists that do (archetypes with MIN_LISTS lists or more ahead of smaller ones,
 * more lists on a tie), then those that only sideboard it, by the same rule on the sideboard. Each with the board the
 * card goes to. Ranking on either board ("playing") compared Exalted Angel with Parallax Replenish, which only sideboards
 * it, and the card then read "0 of 188 lists · unusual pick" in the main deck.
 */
export function seedOrder<T extends { aid: number | null; lists: number; main: number; side: number }>(uses: T[], known: Set<number>): { use: T; board: Board }[] {
  const named = uses.filter((u) => u.aid !== null && known.has(u.aid));
  const rank = (b: Board) => (x: T, y: T) =>
    Number(y.lists >= MIN_LISTS) - Number(x.lists >= MIN_LISTS) || y[b] / Math.max(1, y.lists) - x[b] / Math.max(1, x.lists) || y[b] - x[b];
  const main = named.filter((u) => u.main > 0).sort(rank("main"));
  const side = named.filter((u) => u.main === 0 && u.side > 0).sort(rank("side"));
  return [...main.map((use) => ({ use, board: "main" as Board })), ...side.map((use) => ({ use, board: "side" as Board }))];
}

/** The archetype to compare a list started from a card with, and the board the card starts in (seedOrder's first). */
export function seedArchetype<T extends { aid: number | null; lists: number; main: number; side: number }>(uses: T[], known: Set<number>): { use: T; board: Board } | null {
  return seedOrder(uses, known)[0] ?? null;
}
