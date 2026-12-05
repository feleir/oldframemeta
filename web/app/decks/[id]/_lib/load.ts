// Data for one deck's page (/decks/[id]) and its share image: the deck, its list with prices, the archetype's
// recent card rates, the event's field and, in Old School, the rules checks. One load per request.
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { addMonths } from "@/lib/filters";
import { currentCE, currentCurrency, currentFormat, type GameFormat } from "@/lib/mode";
import { archetypeCardRates, archetypes, deckCards, deckPage, eventDecks, NO_FILTERS, rulesetCards, typicalList } from "@/lib/queries";
import { allIn } from "@/lib/db";
import { eventRuleset, pointsList, pointsSince } from "@/lib/oldschool";
import { listPoints, scoredUnderList } from "@/lib/xpoints";

/** One load per request (metadata and page). An id unknown here but known in the other format opens there. */
export const loadDeck = cache(async (idText: string) => {
  const id = Number(idText);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  const format = await currentFormat();
  const deck = await deckPage(id);
  if (!deck) {
    const other: GameFormat = format === "oldschool" ? "premodern" : "oldschool";
    const there = await allIn<{ id: number }>(other, "SELECT id FROM decks WHERE id = ?", [id]).catch(() => []);
    if (there.length) redirect(`/decks/${id}?format=${other}`);
    notFound();
  }
  const [currency, ce, ruleset] = await Promise.all([currentCurrency(), currentCE(), format === "oldschool" ? eventRuleset(deck.event_id) : null]);
  // X-point events are scored under the points list valid from its first day (earlier ones are not).
  const scored = scoredUnderList(ruleset, deck.lid !== null, deck.date, ruleset === "xpoint" ? await pointsSince() : null);
  const month = deck.date?.slice(0, 7) ?? null;
  // The archetype's lists over the three months up to the deck's (Old School: twelve, it has far fewer), no other filter.
  const recent = month ? { ...NO_FILTERS, from: addMonths(month, format === "oldschool" ? -11 : -2), to: month } : null;
  const [cards, rates, side, field, archs] = await Promise.all([
    deck.lid ? deckCards(deck.lid, currency) : Promise.resolve([]),
    deck.archetype_id !== null && recent ? archetypeCardRates(deck.archetype_id, "main", recent) : Promise.resolve([]),
    deck.archetype_id !== null && recent ? archetypeCardRates(deck.archetype_id, "side", recent) : Promise.resolve([]),
    eventDecks(deck.event_id, currency),
    archetypes(),
  ]);
  // Old School: the points list (X-point scoring and the X-points rule set) and each card's printings and policy prices (the Rules check).
  const [pointRows, rules] = format === "oldschool" && deck.lid ? await Promise.all([pointsList(), rulesetCards(cards.map((c) => c.oracle_id))]) : [null, null];
  const allPoints = pointRows ? new Map(pointRows.map((p) => [p.card, Number(p.points)])) : null;
  const points = scored ? allPoints : null;
  const slug = archs.find((a) => a.id === deck.archetype_id)?.slug ?? "unclassified";
  // No list of its own: the archetype's closest-to-average list of the same months, to point at.
  const typical =
    !deck.lid && deck.archetype_id !== null && recent ? await typicalList(deck.archetype_id, NO_FILTERS, recent.from, recent.to) : null;
  const xpoints = points ? listPoints(cards.map((c) => ({ card: c.name, copies: c.qty })), points) : null;
  return { deck, cards, rates, side, field, format, currency, ce, slug, typical, xpoints, months: format === "oldschool" ? 12 : 3, ruleset, rules, allPoints };
});
