// Data shared by every tab of the archetype page (header stats, card lists, prices). Card lists come
// as one row per list and counts per period and card (lib/queries.ts), never as card rows.
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { cardStatsFrom, shares, type BoardStats } from "@/lib/aggregate";
import { parseCardFilter } from "@/lib/card-filter";
import { pageCardFilter, type PageCardFilter } from "@/lib/card-filter-server";
import { nameKey } from "@/lib/card-names";
import { rawName } from "@/lib/cards";
import { costFrom, defaultGran, significant, type Cost, type ListCost } from "@/lib/evolution";
import { BEFORE_WEEKS, RECENT_WEEKS, recentMoves, type Recent } from "@/lib/recent";
import { periodMonths, periodsBetween, plotWindow, quarterOf, weekStart, type Gran } from "@/lib/periods";
import {
  addMonths,
  filtersQuery,
  monthsBetween,
  parseFilters,
  type Filters,
  type SearchParams,
} from "@/lib/filters";
import type { Currency } from "@/lib/currency";
import { profile, type FormatProfile } from "@/lib/formats";
import { comparisonRange, heavyColors } from "@/lib/meta-overview";
import { isLeague } from "@/lib/finishes";
import type { Conversion, Conversions } from "@/lib/conversion";
import { currentCE, currentCurrency, currentFormat, type GameFormat } from "@/lib/mode";
import { one } from "@/lib/routes";
import { winRate, type MatchRecord, type WinRate } from "@/lib/winrate";
import { matchupsOf, type Cell } from "@/lib/matchups";
import {
  archetypeBySlug,
  archetypesWithDecks,
  archetypeCardCounts,
  archetypeCardKeys,
  archetypeCostCards,
  archetypeDeckRows,
  archetypeLists,
  archetypeRecords,
  archetypes,
  matchupRecords,
  bans,
  cardColors,
  cardInfo,
  cardPriceDate,
  dataMonths,
  fieldCardPlay,
  conversionCounts,
  fieldCounts,
  latestEventDate,
  resolveCards,
  typicalList,
  type Archetype,
  type ArchetypeDeck,
  type ArchetypeList,
  type Ban,
  type CardCount,
  type CardInfo,
} from "@/lib/queries";

export interface ShareStat {
  share: number | null; // 0..1 in the range
  rank: number | null; // among classified archetypes, by decks in the range
  of: number; // classified archetypes with decks in the range (the rank's "of N")
  prev: number | null; // share in the window of equal length just before
  change: number | null; // points
  significant: boolean;
  prevLabel: string | null;
}

export interface ArchetypeData {
  format: GameFormat;
  profile: FormatProfile; // what differs between the formats (lib/formats.ts)
  ce: boolean; // Collectors' Edition counts in the prices (lib/mode.ts currentCE)
  hasLists: boolean; // show the list parts (What changed, the list over time, card filters): the archetype has a card list
  currency: Currency; // the currency every price below is in
  arch: Archetype;
  f: Filters;
  query: string; // filters as a query string
  allMonths: string[];
  plotMonths: string[]; // months on the share line: the range, at least PLOT_MONTHS (lib/periods.ts plotWindow)
  evoMonths: string[]; // the last 12 months with data (evolution)
  evoWeeks: string[]; // the last EVO_WEEKS weeks (Mondays) up to the latest event (weekly evolution)
  evoQuarters: string[]; // Old School: the last EVO_QUARTERS quarters, from the archetype's first card list
  evoYears: string[]; // Old School: the years from the archetype's first card list (at most EVO_YEARS)
  inRange: (m: string) => boolean;
  decks: ArchetypeDeck[]; // all months
  rangeDecks: ArchetypeDeck[];
  lists: ArchetypeList[]; // every card list, all months, by deck id
  cards: CardCount[]; // lists playing each card and copies, per month and board, over the range
  evoCards: CardCount[]; // the same per period of the page's granularity (`gran`), over the evolution's periods
  recent: Recent | null; // cards picked up and dropped in the last 4 weeks (lib/recent.ts); null where the format has no weeks
  gran: Gran; // the evolution's time step: `gran=` when offered, else defaultGran (Old School: year when quarters are thin)
  defaultGran: Gran; // the step without `gran=` (links to it drop the parameter)
  stats: BoardStats; // inclusion and average copies per card over the range's lists
  rangeLists: number; // card lists in range
  top8: number; // top-8 finishes in the range (MTGO league 5-0 lists are not finishes: lib/finishes.ts isLeague)
  wins: number;
  conversion: Conversion | null; // top-8 rate at events with full standings (lib/conversion.ts); null without entries there
  conversionField: Pick<Conversions, "events" | "entries" | "rate">; // the field at those events
  // Match record in the range (MTGO Challenges and TopDeck.gg paper events, lib/winrate.ts); null when it has no such matches.
  winRate: WinRate | null;
  // The same per platform when no platform filter is set (null otherwise); each null without matches there.
  winRateSplit: { mtgo: WinRate | null; paper: WinRate | null } | null;
  // Against each archetype it met (round pairings: TopDeck.gg, lib/matchups.ts): the cells with enough matches, best first.
  matchups: { cells: Cell[]; mirror: Cell | null; thin: number; names: Map<number, { name: string; slug: string }> } | null;
  share: ShareStat;
  monthlyShare: (number | null)[]; // percent per month of plotMonths
  priceDate: string | null;
  listPrice: Map<number, ListCost>;
  cost: Cost;
  typicalId: number | null; // the range's list closest to its average list (lib/queries.ts typicalList)
  // Results' card filter (lib/card-filter.ts: `card=` / `not=`, `match=`, `board=`): its terms and the
  // lists matching them (all months).
  cardFilter: PageCardFilter;
  info: Map<string, CardInfo>;
  keyCard: CardInfo | null;
  keyCards: KeyCard[]; // up to 6 defining cards: in ≥ 50% of lists, ≥ 25 points above the field
  colors: string[]; // W U B R G letters
  subLabel: string | null; // top variant names
  bans: Ban[];
  partialMonth: string | null; // the data's last month while it is still under way (lib/partial-month.ts)
}

const WUBRG = ["W", "U", "B", "R", "G"];

/** The win rate of one archetype's record (lib/winrate.ts), null without a match. */
function rateOf(records: Map<string, MatchRecord>, k: string): WinRate | null {
  const rec = records.get(k);
  return rec && rec.wins + rec.losses > 0 ? winRate(rec) : null;
}

export interface KeyCard {
  card: CardInfo;
  pct: number; // share of the archetype's lists main-decking it (0..1)
  avg: number; // copies when played
}
const EVO_WEEKS = 16;
// Old School evolution: five years of quarters (its lists start in late 2021), ten of years.
const EVO_QUARTERS = 20;
const EVO_YEARS = 10;

/** The page's query string with `format` set (overriding the cookie, so Premodern is written too). */
function withFormat(sp: SearchParams, fmt: GameFormat): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v ? [v] : []) p.append(k, x);
  p.set("format", fmt);
  return p.toString();
}

export async function loadArchetype(
  params: Promise<{ slug: string }>,
  searchParams: Promise<SearchParams>,
): Promise<ArchetypeData & { sp: SearchParams }> {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  return load(slug, JSON.stringify(sp));
}

// One load per request: generateMetadata and the page both ask for it (React's cache is per request).
const load = cache(async (slug: string, spJson: string): Promise<ArchetypeData & { sp: SearchParams }> => {
  const sp = JSON.parse(spJson) as SearchParams;
  const arch = await archetypeBySlug(slug);
  // A slug unknown here, or an archetype with no decks at all in this format, may belong to the
  // other one (an Old School link opened without the cookie, say): send it there with the same
  // query string, 307, so shared links work for everyone.
  const fmt = await currentFormat();
  if (!arch || (arch.id !== null && !(await archetypesWithDecks(fmt)).some((a) => a.slug === slug))) {
    const other: GameFormat = fmt === "oldschool" ? "premodern" : "oldschool";
    if ((await archetypesWithDecks(other)).some((a) => a.slug === slug)) redirect(`/archetypes/${slug}?${withFormat(sp, other)}`);
  }
  if (!arch) notFound();
  const currency = await currentCurrency();
  // Independent queries run together (cold starts are frequent on a machine that stops when idle).
  const [{ first, last, partial: partialMonth }, latestEvent, allArchetypes, priceDate, banList] = await Promise.all([
    dataMonths(),
    latestEventDate(),
    archetypes(),
    cardPriceDate(currency),
    bans(),
  ]);
  const f = parseFilters(sp, first, last, fmt, currency);
  const allMonths = monthsBetween(first, last);
  const plotMonths = plotWindow(f.from, f.to, first);
  const evoFrom = addMonths(last, -11) < first ? first : addMonths(last, -11);
  const evoMonths = monthsBetween(evoFrom, last);
  const lastWeek = weekStart(latestEvent ?? `${last}-01`);
  const evoWeeks = Array.from({ length: EVO_WEEKS }, (_, i) => {
    const d = new Date(`${lastWeek}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 7 * (EVO_WEEKS - 1 - i));
    return d.toISOString().slice(0, 10);
  });
  const inRange = (m: string) => m >= f.from && m <= f.to;
  const key = (aid: number | null) => (aid === null ? "null" : String(aid));

  // Quarters and years start at the archetype's first card list (below), so a young archetype has no
  // empty columns before it; its counts are read from the first period that may show.
  const qFrom = addMonths(periodMonths(quarterOf(last), "quarter")[0], -3 * (EVO_QUARTERS - 1));
  const yFrom = `${Number(last.slice(0, 4)) - EVO_YEARS + 1}-01`;
  const prof = profile(fmt);
  const evoSince = (g: Gran) => ({ month: evoMonths[0], week: evoWeeks[0], quarter: quarterOf(qFrom), year: yFrom.slice(0, 4) })[g];
  const evoCardsFor = (g: Gran) => archetypeCardCounts(arch.id, f, g, evoSince(g));
  // The time step: the URL's, else the first offered, unless a coarser one is offered (Old School's
  // year), which takes over when the archetype's quarters are thin: that needs its lists first.
  const asked = prof.grans.find((g) => g === one(sp.gran)) ?? null;
  const known = asked ?? (prof.grans.includes("year") && prof.grans[0] !== "year" ? null : prof.grans[0]);
  const cardTerms = parseCardFilter(sp).terms.length > 0;
  // The last 4 weeks against the 8 before (lib/recent.ts): weekly counts, from the evolution's when it is weekly.
  const recentWeeks = evoWeeks.slice(-(RECENT_WEEKS + BEFORE_WEEKS));
  const weekly = prof.grans.includes("week");
  const [counts, decks, lists, cards, knownEvoCards, costCards, typicalId, cardKeys, conv, records, platformRecords, pairs] = await Promise.all([
    fieldCounts(f, null, null),
    archetypeDeckRows(arch.id, f),
    archetypeLists(arch.id, f, currency),
    archetypeCardCounts(arch.id, f, "month", f.from, f.to),
    known ? evoCardsFor(known) : null,
    archetypeCostCards(arch.id, f, f.from, f.to, currency),
    typicalList(arch.id, f, f.from, f.to),
    cardTerms ? archetypeCardKeys(arch.id, f) : [],
    conversionCounts(f),
    archetypeRecords(f, f.from, f.to),
    // With no platform filter, MTGO's and paper's rates apart too.
    f.platform === "all" ? Promise.all([archetypeRecords({ ...f, platform: "mtgo" }, f.from, f.to), archetypeRecords({ ...f, platform: "paper" }, f.from, f.to)]) : null,
    arch.id !== null ? matchupRecords(f, f.from, f.to) : [],
  ]);
  const weekCounts = !weekly ? null : known === "week" && knownEvoCards ? knownEvoCards : await archetypeCardCounts(arch.id, f, "week", recentWeeks[0]);
  const listsPerWeek = new Map<string, number>();
  for (const l of lists) {
    const w = weekStart(l.date);
    listsPerWeek.set(w, (listsPerWeek.get(w) ?? 0) + 1);
  }
  const recent = weekCounts ? recentMoves(weekCounts, listsPerWeek, recentWeeks) : null;

  // Share, rank and change vs the window of equal length just before the range.
  const cur = shares(counts.filter((c) => inRange(c.month)));
  // The same range as /archetypes' change (lib/meta-overview.ts comparisonRange: clipped to the data, none when too short).
  const prevRange = comparisonRange(f.from, f.to, first);
  const hasPrev = prevRange !== null;
  const [pFrom, pTo] = prevRange ?? ["", ""];
  const prev = shares(counts.filter((c) => hasPrev && c.month >= pFrom && c.month <= pTo));
  const mineN = cur.by.get(key(arch.id)) ?? 0;
  const prevN = prev.by.get(key(arch.id)) ?? 0;
  const ranked = allArchetypes
    .filter((a) => a.id !== null)
    .map((a) => ({ id: a.id, n: cur.by.get(key(a.id)) ?? 0 }))
    .filter((a) => a.n > 0)
    .sort((a, b) => b.n - a.n);
  const rankIdx = ranked.findIndex((a) => a.id === arch.id);
  const shareNow = cur.total ? mineN / cur.total : null;
  const sharePrev = hasPrev && prev.total ? prevN / prev.total : null;
  const share: ShareStat = {
    share: shareNow,
    rank: rankIdx >= 0 ? rankIdx + 1 : null,
    of: ranked.length,
    prev: sharePrev,
    change: shareNow !== null && sharePrev !== null ? 100 * (shareNow - sharePrev) : null,
    significant: sharePrev !== null && significant(mineN, cur.total, prevN, prev.total),
    prevLabel: hasPrev ? `${pFrom}..${pTo}` : null,
  };
  const monthlyShare = plotMonths.map((m) => {
    const s = shares(counts.filter((c) => c.month === m));
    return s.total ? (100 * (s.by.get(key(arch.id)) ?? 0)) / s.total : null;
  });

  const firstList = lists.reduce((a, r) => (r.month < a ? r.month : a), last);
  const evoQuarters = periodsBetween(firstList > qFrom ? firstList : qFrom, last, "quarter");
  const evoYears = periodsBetween(firstList > yFrom ? firstList : yFrom, last, "year");
  const perQuarter = new Map<string, number>();
  for (const l of lists) perQuarter.set(quarterOf(l.month), (perQuarter.get(quarterOf(l.month)) ?? 0) + 1);
  const autoGran = defaultGran(prof.grans, lists.length ? evoQuarters.map((q) => perQuarter.get(q) ?? 0) : []);
  const gran = asked ?? autoGran;
  const evoCards = knownEvoCards ?? (await evoCardsFor(gran));

  const rangeDecks = decks.filter((d) => inRange(d.month));
  const rangeListRows = lists.filter((l) => inRange(l.month));
  // Card values resolve against the archetype's own cards (keys from the evolution's cells, or names),
  // then the format's cards table (a card this archetype never plays matches no list).
  const resolveHere = async (values: string[]) => {
    const here = values.map((v) => cardKeys.find((c) => c.key === v) ?? cardKeys.find((c) => nameKey(c.name) === nameKey(rawName(v))));
    const elsewhere = await resolveCards(values.filter((_, i) => !here[i]));
    let j = 0;
    return values.map((v, i) => (here[i] ? { value: v, key: here[i]!.key, name: here[i]!.name } : elsewhere[j++]));
  };
  const cardFilterP = pageCardFilter(sp, resolveHere);

  // Card details for the cards the page shows: the range's (key cards, colours) and the evolution's.
  const ids = [...new Set([...cards, ...evoCards].map((r) => r.oracle_id).filter((x): x is string => !!x))];
  const [info, cardFilter] = await Promise.all([cardInfo(ids), cardFilterP]);
  const listPrice = new Map<number, ListCost>(lists.map((l) => [l.lid, { lid: l.lid, price: l.price, missing: l.missing }]));
  const cost = costFrom(rangeListRows.map((l) => listPrice.get(l.lid)!), costCards);

  // Signature card: the non-land card most over-played here compared with the whole field.
  const stats = cardStatsFrom(cards, rangeListRows.length);
  const isLand = (id: string | null) => !!id && /\bLand\b/.test(info.get(id)?.type_line ?? "");
  const core = stats.main.filter((s) => s.oracle_id && s.pct >= 0.5 && !isLand(s.oracle_id));
  // Field play (only needed when there is a core) and the colours share one round trip: the core's,
  // or every main-deck card's where pips count copies (colorRule `copies`, lib/meta-overview.ts heavyColors).
  const byCopies = prof.colorRule === "copies";
  const colorIds = (byCopies ? stats.main : core).map((s) => s.oracle_id).filter((x): x is string => !!x);
  const [field, colorMap] = await Promise.all([core.length ? fieldCardPlay(f.from, f.to, core.map((s) => s.oracle_id!)) : null, cardColors(colorIds)]);
  let keyCard: CardInfo | null = null;
  let keyCards: KeyCard[] = [];
  if (field) {
    const lift = (s: (typeof core)[number]) => s.pct - (field.lists ? (field.by.get(s.oracle_id!) ?? 0) / field.lists : 0);
    const byLift = [...core].sort((a, b) => lift(b) - lift(a) || b.pct - a.pct);
    keyCard = info.get(byLift[0].oracle_id!) ?? null;
    // Key cards: in most lists (≥ 50%) and played more here than in the rest of the field; the six that
    // stand out most, shown most played first (each prints its share of lists, so they read in order).
    keyCards = byLift
      .filter((s) => lift(s) >= 0.25)
      .slice(0, 6)
      .sort((a, b) => b.pct - a.pct || lift(b) - lift(a))
      .map((s) => ({ card: info.get(s.oracle_id!)!, pct: s.pct, avg: s.avg }))
      .filter((k) => k.card);
  }

  // Colour pips: colours of the cards most lists play, weighted by inclusion.
  const weight = new Map<string, number>();
  for (const s of core) for (const c of colorMap.get(s.oracle_id!) ?? "") weight.set(c, (weight.get(c) ?? 0) + s.pct);
  const colors = byCopies
    ? heavyColors(
        stats.main.map((s) => ({
          colors: s.oracle_id ? (colorMap.get(s.oracle_id) ?? null) : null,
          type_line: s.oracle_id ? (info.get(s.oracle_id)?.type_line ?? null) : null,
          copies: s.pct * s.avg,
        })),
      ).split("")
    : WUBRG.filter((c) => (weight.get(c) ?? 0) >= 1);

  const variantCount = new Map<string, number>();
  for (const d of rangeDecks) if (d.variant && d.variant !== arch.name) variantCount.set(d.variant, (variantCount.get(d.variant) ?? 0) + 1);
  // Only variant names that a fair number of decks share (≥ 3 decks and ≥ 5% of them).
  const minVariant = Math.max(3, 0.05 * rangeDecks.length);
  const topVariants = [...variantCount]
    .filter(([, n]) => n >= minVariant)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([v]) => v);

  return {
    format: fmt,
    profile: prof,
    ce: await currentCE(),
    hasLists: lists.length > 0,
    currency,
    sp,
    arch,
    f,
    query: filtersQuery(f),
    allMonths,
    plotMonths,
    evoMonths,
    evoWeeks,
    evoQuarters,
    evoYears,
    inRange,
    decks,
    rangeDecks,
    lists,
    cards,
    evoCards,
    recent,
    gran,
    defaultGran: autoGran,
    stats,
    rangeLists: stats.lists,
    top8: rangeDecks.filter((d) => (d.rank_high ?? 99) <= 8 && !isLeague(d.event)).length,
    wins: rangeDecks.filter((d) => d.rank_high === 1 && !isLeague(d.event)).length,
    conversion: conv.by.get(key(arch.id)) ?? null,
    conversionField: { events: conv.events, entries: conv.entries, rate: conv.rate },
    winRate: rateOf(records, key(arch.id)),
    winRateSplit: platformRecords ? { mtgo: rateOf(platformRecords[0], key(arch.id)), paper: rateOf(platformRecords[1], key(arch.id)) } : null,
    matchups: (() => {
      const mine = profile(fmt).matchups && arch.id !== null && pairs.length ? matchupsOf(pairs, arch.id) : null;
      if (!mine || (!mine.cells.length && !mine.mirror && !mine.thin)) return null;
      return { ...mine, names: new Map(allArchetypes.filter((a) => a.id !== null).map((a) => [a.id!, { name: a.name, slug: a.slug }])) };
    })(),
    share,
    monthlyShare,
    priceDate,
    listPrice,
    cost,
    typicalId,
    cardFilter,
    info,
    keyCard,
    keyCards,
    colors,
    subLabel: topVariants.length ? topVariants.join(" / ") : null,
    bans: banList,
    partialMonth,
  };
});
