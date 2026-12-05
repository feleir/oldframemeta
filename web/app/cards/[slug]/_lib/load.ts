// Data for one card's page (/cards/[slug]), in the request's format: how much it is played (the
// range against the range before it, and by month), which archetypes play it and how (main deck,
// sideboard, copies), what it costs, the decks that placed with it and the cards played beside it,
// plus a line on the other format. One load per request (generateMetadata and the page share it).
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { aidKey } from "@/lib/aggregate";
import type { Currency } from "@/lib/currency";
import { filtersQuery, parseFilters, type Filters, type SearchParams } from "@/lib/filters";
import { profile, type FormatProfile } from "@/lib/formats";
import { comparisonRange } from "@/lib/meta-overview";
import { pointsList } from "@/lib/oldschool";
import { currentCE, currentCurrency, currentFormat, type GameFormat } from "@/lib/mode";
import { plotWindow } from "@/lib/periods";
import {
  archetypes,
  bans,
  cardArchetypeUse,
  cardRecords,
  cardBySlug,
  cardFinishes,
  cardMonthly,
  cardPriceDetail,
  cardPriceHistory,
  coPlayed,
  coPlayedInArchetypes,
  dataMonths,
  rulesetCards,
  searchableCards,
  type Archetype,
  type Ban,
  type CardArchetypeUse,
  type CardFinish,
  type CardMonth,
  type CardPageInfo,
  type CardPriceDetail,
  type CoPlayed,
  type CoPlayedHere,
  type PricePoint,
  type RulesetCard,
} from "@/lib/queries";
import { slugify } from "@/lib/slug";
import { winRate, type WinRate } from "@/lib/winrate";
import { isSignificant } from "@/lib/stats";

export interface Play {
  lists: number; // field card lists
  playing: number; // lists with the card, either board
  main: number; // lists with it main deck
}

export interface ArchetypeUse extends CardArchetypeUse {
  arch: Archetype;
  fieldShare: number; // the archetype's share of field decks in the range (0..1)
}

export interface CardData {
  format: GameFormat;
  other: GameFormat;
  profile: FormatProfile;
  currency: Currency;
  ce: boolean;
  card: CardPageInfo;
  f: Filters;
  query: string; // filters as a query string
  allMonths: { first: string; last: string };
  plotMonths: string[];
  monthly: (number | null)[]; // percent of lists playing it, per month of plotMonths
  range: Play;
  prev: (Play & { from: string; to: string }) | null;
  significant: boolean;
  uses: ArchetypeUse[]; // archetypes playing it in the range, most lists first
  mainCopies: number | null; // copies per list when main-decked, over the range
  sideCopies: number | null;
  price: CardPriceDetail | undefined;
  history: PricePoint[]; // the cheapest printing's price over time (lib/queries.ts cardPriceHistory)
  finishes: CardFinish[]; // decks with it in the range (all placings), newest first
  co: CoPlayed[];
  coHere: CoPlayedHere[]; // what goes with it beyond its archetypes (lib/queries.ts coPlayedInArchetypes)
  bans: Ban[]; // ban-list changes of this card
  elsewhere: { share: number; lists: number; legality: string | null } | null; // the other format, last 12 months
  // Old School only: its printings and prices per rule-set price policy, and its X-points cost (components/card/RuleSets.tsx).
  rules: { card: RulesetCard | null; points: number | null } | null;
  // MTGO Challenge decks (mtgo.com match records) in the range: those playing it (either board) and the rest; null without any.
  winRates: { with: WinRate; without: WinRate; decks: number; playing: number } | null;
}

const sum = (ms: CardMonth[], from: string, to: string): Play =>
  ms.filter((m) => m.month >= from && m.month <= to).reduce((a, m) => ({ lists: a.lists + m.lists, playing: a.playing + m.playing, main: a.main + m.main }), { lists: 0, playing: 0, main: 0 });

export async function loadCard(params: Promise<{ slug: string }>, searchParams: Promise<SearchParams>): Promise<CardData & { sp: SearchParams }> {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  return load(slug, JSON.stringify(sp));
}

/** The query string with `format` set (overriding the cookie). */
function withFormat(sp: SearchParams, fmt: GameFormat): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v ? [v] : []) p.append(k, x);
  p.set("format", fmt);
  return p.toString();
}

const load = cache(async (slug: string, spJson: string): Promise<CardData & { sp: SearchParams }> => {
  const sp = JSON.parse(spJson) as SearchParams;
  const format = await currentFormat();
  const other: GameFormat = format === "oldschool" ? "premodern" : "oldschool";
  const card = await cardBySlug(slug);
  const legalHere = (c: CardPageInfo) => (format === "oldschool" ? c.oldschool : c.premodern);
  // The other format's searchable cards: its legal cards and every card its lists play.
  const otherCards = await searchableCards(other).catch(() => []);
  const there = otherCards.find((c) => slugify(c.name) === slug);
  // Unknown here, or neither legal nor ever played here while the other format has it: open it there
  // (a Mox opened from a Premodern page, an Old School link without the cookie).
  if (there && (!card || (!["legal", "restricted", "banned"].includes(legalHere(card) ?? "") && !(await searchableCards(format)).some((c) => c.oracle_id === card.oracle_id && c.lists > 0)))) {
    redirect(`/cards/${slug}?${withFormat(sp, other)}`);
  }
  if (!card) notFound();

  const [currency, ce, months] = await Promise.all([currentCurrency(), currentCE(), dataMonths()]);
  const f = parseFilters(sp, months.first, months.last, format, currency);
  const prevRange = comparisonRange(f.from, f.to, months.first);
  const plotMonths = plotWindow(f.from, f.to, months.first);
  const start = prevRange && prevRange[0] < plotMonths[0] ? prevRange[0] : plotMonths[0];
  const [monthRows, useRows, archs, price, finishes, co, coHere, allBans, history, rules, records] = await Promise.all([
    cardMonthly(card.oracle_id, f, start, f.to),
    cardArchetypeUse(card.oracle_id, f),
    archetypes(),
    cardPriceDetail(card.oracle_id, currency),
    cardFinishes(card.oracle_id, f, false, currency),
    coPlayed(card.oracle_id, f, 12),
    coPlayedInArchetypes(card.oracle_id, f, 10),
    bans(),
    cardPriceHistory(card.oracle_id, currency),
    format === "oldschool"
      ? Promise.all([rulesetCards([card.oracle_id]), pointsList()]).then(([m, pts]) => ({
          card: m.get(card.oracle_id) ?? null,
          points: Number(pts.find((p) => p.card === card.name)?.points ?? 0) || null,
        }))
      : null,
    cardRecords(card.oracle_id, f, f.from, f.to),
  ]);
  const byMonth = new Map(monthRows.map((m) => [m.month, m]));
  const monthly = plotMonths.map((m) => {
    const r = byMonth.get(m);
    return r && r.lists ? (100 * r.playing) / r.lists : null;
  });
  const range = sum(monthRows, f.from, f.to);
  const prev = prevRange ? { ...sum(monthRows, prevRange[0], prevRange[1]), from: prevRange[0], to: prevRange[1] } : null;
  const significant = !!prev && prev.lists > 0 && range.lists > 0 && isSignificant(prev.playing, prev.lists, range.playing, range.lists);

  const byId = new Map(archs.map((a) => [aidKey(a.id), a]));
  const decks = useRows.reduce((a, u) => a + u.decks, 0);
  const uses = useRows
    .filter((u) => u.playing > 0)
    .map((u) => ({ ...u, arch: byId.get(aidKey(u.aid)) ?? archs.find((a) => a.id === null)!, fieldShare: decks ? u.decks / decks : 0 }))
    .sort((a, b) => b.playing - a.playing || b.decks - a.decks);
  const mainLists = useRows.reduce((a, u) => a + u.main, 0);
  const sideLists = useRows.reduce((a, u) => a + u.side, 0);
  const t = otherCards.find((c) => c.oracle_id === card.oracle_id);

  return {
    format,
    other,
    profile: profile(format),
    currency,
    ce,
    card,
    f,
    query: filtersQuery(f),
    allMonths: months,
    plotMonths,
    monthly,
    range,
    prev,
    significant,
    uses,
    mainCopies: mainLists ? useRows.reduce((a, u) => a + u.main_copies, 0) / mainLists : null,
    sideCopies: sideLists ? useRows.reduce((a, u) => a + u.side_copies, 0) / sideLists : null,
    price,
    history,
    finishes,
    co,
    coHere,
    bans: allBans.filter((b) => b.oracle_id === card.oracle_id || b.card === card.name),
    elsewhere: t ? { share: t.of ? t.lists / t.of : 0, lists: t.lists, legality: t.legality } : null,
    rules,
    winRates:
      records && records.with.wins + records.with.losses > 0
        ? { with: winRate(records.with), without: winRate(records.without), decks: records.decks, playing: records.playing }
        : null,
    sp,
  };
});
