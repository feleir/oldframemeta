// SQL and assembly for the deck builder (app/build): one archetype's numbers under the page filters
// (app/api/build/route.ts sends them as one JSON the browser runs every check on), and the card
// details for cards added from the search (app/api/build/cards/route.ts) or read from a list.
// Reuses lib/queries.ts wherever it can (card rates, typical list, list prices, hoser use); every
// query goes through lib/db.ts's result cache, so a second visitor of the same archetype and
// filters costs nothing until the next data load. The pure parts are lib/builder.ts, lib/builder-advice.ts
// (the next steps: flex slots, sideboard plan, cheaper swaps, a start from one card) and lib/mana.ts.
import { listStats, type ArchData, type CardData } from "./builder";
import { archTags, fieldArchetypes, seedArchetype, seedOrder, swapData, type FieldArch, type SeedData } from "./builder-advice";
import { NAME_KEY_SQL, nameKey } from "./card-names";
import type { Board } from "./cards";
import { marketplace, type Currency } from "./currency";
import { all, allIn } from "./db";
import { describeFilters, type Filters } from "./filters";
import { printingNote, profile, type GameFormat } from "./formats";
import { rulesetForFilter } from "./rulesets";
import { ALL_HOSERS, HOSERS, type HoserUse } from "./hate";
import { pointsList } from "./oldschool";
import { weekStart } from "./periods";
import { quantile } from "./prices";
import {
  aggDecksWhere,
  archetypeCardCounts,
  archetypeCardRates,
  archetypeLists,
  archetypes,
  cardArchetypeUse,
  coPlayed,
  coPlayedInArchetypes,
  fieldCounts,
  hoserUse,
  latestEventDate,
  lookupCards,
  typicalList,
  type Archetype,
  type RangeFilters,
} from "./queries";
import { BEFORE_WEEKS, RECENT_WEEKS, recentMoves } from "./recent";

/**
 * At most this many names, and as many ids, per /api/build/cards request (app/api/build/cards/route.ts):
 * a deck has 75 cards. Calls from the server (buildData: every card of the archetype's lists) are not capped.
 */
export const MAX_LOOKUP = 600;

/**
 * Card details by oracle id or by name (nameKey; the first half of a split card matches too), in the
 * format's cards table, with the cheapest price in `cur` and the format's legality (lib/queries.ts lookupCards).
 */
export async function buildCards(ids: string[], names: string[], fmt: GameFormat, cur: Currency): Promise<CardData[]> {
  const rows = await lookupCards(ids, names, cur, { legality: fmt });
  return rows.map((c) => ({
    key: c.oracle_id,
    name: c.name,
    type_line: c.type_line,
    mana_cost: c.mana_cost,
    cmc: c.cmc,
    price: c.price,
    product_id: c.product_id,
    image: c.image_normal,
    thumb: c.image_small,
    legality: c.legality,
  }));
}

/** Unknown names looked up in the other format at most. */
const MAX_ELSEWHERE = 200;

/**
 * Pasted names this format's cards do not have, looked up in the other format's (Chain Lightning, Mana Drain are
 * Old School cards, not Premodern ones): nameKey → the card's name there. Empty when that schema is missing.
 */
export async function knownElsewhere(names: string[], fmt: GameFormat): Promise<Map<string, string>> {
  const keys = [...new Set(names.map(nameKey))].sort().slice(0, MAX_ELSEWHERE);
  if (!keys.length) return new Map();
  const other: GameFormat = fmt === "oldschool" ? "premodern" : "oldschool";
  const keysJson = JSON.stringify(keys);
  const rows = await allIn<{ name: string; k1: string; k2: string | null }>(
    other,
    `WITH wanted AS MATERIALIZED (SELECT value AS v FROM json_each(?))
     SELECT name, k1, k2 FROM (
       SELECT name, ${NAME_KEY_SQL("name")} AS k1,
              CASE WHEN instr(name, ' // ') > 0 THEN ${NAME_KEY_SQL("substr(name, 1, instr(name, ' // ') - 1)")} ELSE NULL END AS k2
       FROM cards
     ) WHERE k1 IN (SELECT v FROM wanted) OR (k2 IS NOT NULL AND k2 IN (SELECT v FROM wanted))`,
    [keysJson],
  ).catch(() => []);
  const out = new Map<string, string>();
  for (const r of rows) {
    out.set(r.k1, r.name);
    if (r.k2 && !out.has(r.k2)) out.set(r.k2, r.name);
  }
  return out;
}

/**
 * Per card list of the archetype under the filters: main-deck copies per card (for land counts, sources and curve per
 * list). From agg_deck_cards, decoded through card_keys; once per list (two decks may share one). Exported for
 * lib/__tests__/summary-parity.test.ts.
 */
export async function mainRows(aid: number, f: RangeFilters): Promise<{ lid: number; key: string; qty: number }[]> {
  const a = aggDecksWhere(f, f.from, f.to);
  return all(
    `SELECT l.lid, k.key, dc.main_qty AS qty
     FROM (SELECT DISTINCT a.lid FROM agg_decks a ${a.sql} AND a.aid = ? AND a.lid IS NOT NULL) l
     JOIN agg_deck_cards dc ON dc.lid = l.lid AND dc.main_qty > 0
     JOIN card_keys k ON k.n = dc.n`,
    [...a.params, aid],
  );
}

/**
 * The hosers the field is counted for: every card of lib/hate.ts HOSERS under its tag (the sideboard plan's
 * "what the field brings against it"); the land destruction lands are part of the non-basic land hate (the Mana
 * check's Wasteland line), as on the archetype page.
 */
const FIELD_HOSERS = ALL_HOSERS; // lib/hate.ts: every hoser, Wasteland and Strip Mine under "nonbasic"

/** The main-deck cards the archetype's lists picked up in the last RECENT_WEEKS weeks (lib/recent.ts); null without weeks (Old School) or lists. */
async function risingKeys(aid: number, f: Filters, fmt: GameFormat, lists: { date: string }[]): Promise<string[] | null> {
  if (!profile(fmt).grans.includes("week")) return null;
  const latest = await latestEventDate();
  if (!latest) return null;
  const last = new Date(`${weekStart(latest)}T00:00:00Z`);
  const n = RECENT_WEEKS + BEFORE_WEEKS;
  const weeks = Array.from({ length: n }, (_, i) => {
    const d = new Date(last);
    d.setUTCDate(d.getUTCDate() - 7 * (n - 1 - i));
    return d.toISOString().slice(0, 10);
  });
  const perWeek = new Map<string, number>();
  for (const l of lists) {
    const w = weekStart(l.date);
    perWeek.set(w, (perWeek.get(w) ?? 0) + 1);
  }
  const r = recentMoves(await archetypeCardCounts(aid, f, "week", weeks[0]), perWeek, weeks, 100);
  return r.enough ? r.rising.filter((m) => m.board === "main").map((m) => m.key) : null;
}

/** The most played other archetypes in the range under the filters, each with its hate tags from its main-deck card rates. */
async function fieldOf(aid: number, f: Filters, fmt: GameFormat): Promise<ArchData["field"]> {
  const [counts, archs] = await Promise.all([fieldCounts(f, f.from, f.to), archetypes()]);
  const { total, top } = fieldArchetypes(counts, aid, archs);
  const rates = await Promise.all(top.map((a) => archetypeCardRates(a.id, "main", f)));
  const out: FieldArch[] = top.map((a, i) => {
    const r = rates[i];
    const lists = r[0]?.total ?? 0;
    return { slug: a.slug, name: a.name, decks: a.decks, share: a.share, lists, tags: archTags(r, lists, profile(fmt).colorRule) };
  });
  return { decks: total, archetypes: out };
}

/**
 * Which prices the card details carry, in words, for the Swaps tab: the page's own printing rule ("cheapest Cardmarket
 * old-frame printing, Collectors' Edition included"), and, when the filters pick an Old School rule set that prices
 * 93/94 printings only (Swedish), that its prices are the rule set check's, not these: the two are never mixed.
 */
export function priceNote(fmt: GameFormat, cur: Currency, ce: boolean, rules: string | null | undefined): string {
  const rs = fmt === "oldschool" ? rulesetForFilter(rules) : null;
  const base = `Prices: the cheapest ${marketplace(cur)} ${printingNote(fmt, ce)}, as in the price check.`;
  return rs?.pricePolicy === "originals" ? `${base} ${rs.label} rules ask for 93/94 printings: their prices are in the rule set check, not here.` : base;
}

/** Everything the builder's checks need for one archetype under the filters (lib/builder.ts ArchData). `ce`: the prices count CE/IE. */
export async function buildData(arch: Archetype & { id: number }, f: Filters, fmt: GameFormat, cur: Currency, ce = false): Promise<ArchData> {
  const [main, side, rows, typicalId, lists, hate, points, field] = await Promise.all([
    archetypeCardRates(arch.id, "main", f),
    archetypeCardRates(arch.id, "side", f),
    mainRows(arch.id, f),
    typicalList(arch.id, f, f.from, f.to),
    archetypeLists(arch.id, f, cur),
    hoserUse(arch.id, FIELD_HOSERS, f),
    fmt === "oldschool" ? pointsList().catch(() => []) : Promise.resolve(null),
    fieldOf(arch.id, f, fmt),
  ]);
  const rising = await risingKeys(arch.id, f, fmt, lists);
  const keys = [...new Set([...main, ...side].map((r) => r.key))];
  const found = await buildCards(keys, [], fmt, cur);
  const byKey = new Map(found.map((c) => [c.key, c]));
  // Cards the data never matched (raw:<name>) keep what the lists say of them.
  for (const r of [...main, ...side]) {
    if (!byKey.has(r.key)) {
      byKey.set(r.key, {
        key: r.key,
        name: r.name,
        type_line: r.type_line,
        mana_cost: r.mana_cost,
        cmc: null,
        price: null,
        product_id: null,
        image: null,
        thumb: null,
        legality: null,
      });
    }
  }
  const inRange = lists
    .filter((l) => l.month >= f.from && l.month <= f.to)
    .map((l) => l.price)
    .sort((a, b) => a - b);
  return {
    slug: arch.slug,
    name: arch.name,
    format: fmt,
    currency: cur,
    lists: main[0]?.total ?? side[0]?.total ?? 0,
    from: f.from,
    to: f.to,
    label: describeFilters(f),
    priceNote: priceNote(fmt, cur, ce && !!profile(fmt).collectorsEdition, f.rules),
    main: main.map((r) => ({ key: r.key, lists: r.lists, copies: r.copies })),
    side: side.map((r) => ({ key: r.key, lists: r.lists, copies: r.copies })),
    cards: [...byKey.values()],
    ...listStats(rows, byKey),
    medianPrice: quantile(inRange, 0.5),
    typicalId,
    hate: {
      lists: hate.lists,
      cards: hate.uses
        .filter((u) => u.name !== null && u.any > 0 && u.tag === "nonbasic")
        .map((u) => ({ name: u.name!, lists: u.any }))
        .sort((a, b) => b.lists - a.lists),
    },
    points: points ? Object.fromEntries(points.map((p) => [p.card, p.points])) : null,
    rising,
    swaps: swapData(rows, byKey),
    field,
    fieldHate: { lists: hate.lists, uses: hate.uses.filter((u): u is HoserUse => u.tag in HOSERS) },
  };
}

/** The seed's ideas for a card by oracle id under the filters; null when no card has that id in the format. */
export async function seedData(oracleId: string, f: Filters, fmt: GameFormat, cur: Currency): Promise<SeedData | null> {
  const [[card], uses, along, beyond, archs] = await Promise.all([
    buildCards([oracleId], [], fmt, cur),
    cardArchetypeUse(oracleId, f),
    coPlayed(oracleId, f, 12),
    coPlayedInArchetypes(oracleId, f, 10),
    archetypes(),
  ]);
  if (!card) return null;
  const named = new Map(archs.filter((a) => a.id !== null).map((a) => [a.id!, a]));
  const ids = [...new Set([...along.map((c) => c.oracle_id), ...beyond.map((c) => c.oracle_id)])];
  return {
    card,
    archetypes: seedOrder(numericUses(uses), new Set(named.keys()))
      .slice(0, 8)
      .map(({ use: u }) => ({ slug: named.get(u.aid!)!.slug, name: named.get(u.aid!)!.name, playing: u.playing, main: u.main, side: u.side, lists: u.lists })),
    alongside: along.map((c) => ({ key: c.oracle_id, name: c.name, with: c.with_n, lists: c.card_lists })),
    beyond: beyond.map((c) => ({ key: c.oracle_id, name: c.name, with: c.with_n, lists: c.card_lists, expected: c.expected })),
    cards: ids.length ? await buildCards(ids, [], fmt, cur) : [],
  };
}

/** The counts of lib/queries.ts cardArchetypeUse as numbers (a driver may hand big integers over as strings). */
const numericUses = <T extends { lists: number; playing: number; main: number; side: number }>(uses: T[]): T[] =>
  uses.map((u) => ({ ...u, lists: Number(u.lists), playing: Number(u.playing), main: Number(u.main), side: Number(u.side) }));

/**
 * The archetype a list started from the card compares with, and the board the card starts in (lib/builder-advice.ts
 * seedArchetype): the archetype main-decking it in the largest share of its lists; when none main-decks it, the one
 * sideboarding it most, and the card starts in the sideboard.
 */
export async function seedBase(oracleId: string, f: Filters, known: Archetype[]): Promise<{ slug: string; name: string; board: Board } | null> {
  const ids = new Set(known.flatMap((a) => (a.id === null ? [] : [a.id])));
  const top = seedArchetype(numericUses(await cardArchetypeUse(oracleId, f)), ids);
  const a = top && known.find((x) => x.id === top.use.aid);
  return a ? { slug: a.slug, name: a.name, board: top.board } : null;
}
