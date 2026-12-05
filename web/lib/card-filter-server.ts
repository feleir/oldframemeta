// The card filter for a page (lib/card-filter.ts + lib/queries.ts): its terms read from the query
// string, resolved to card keys, the matcher over card lists, the chips' names and a description.
// A name that matches no card still filters, as the raw name a list may carry (raw:Name).
import { cardFilterParams, describeCardFilter, parseCardFilter, type CardFilterSpec } from "./card-filter";
import { rawKey } from "./cards";
import type { SearchParams } from "./filters";
import { listsMatching, resolveCards, type CardTerms, type ListMatcher, type ResolvedCard } from "./queries";

// The pure URL builders live in lib/card-filter.ts (unit-tested); pages take them from here with pageCardFilter.
export { cardFilterQuery, withCardFilter, withCardFilterPage } from "./card-filter";

/** A page's card filter without the matcher: for a page whose query takes the terms itself (/decks: deckSearch). */
export interface PageCardTerms {
  spec: CardFilterSpec;
  active: boolean; // any card in the filter
  terms: CardTerms; // the card keys with and without, the match and board
  cards: { name: string; found: boolean }[]; // per term, for the chips
  keys: string[]; // per term, its card key (oracle id, or raw:Name)
  text: string; // "with A and B, without C" ("" without cards)
  params: [string, string][]; // the filter as query-string pairs
}

export interface PageCardFilter extends PageCardTerms {
  matcher: ListMatcher;
}

type Resolve = (values: string[]) => Promise<ResolvedCard[]>;

/**
 * The page's card filter, its terms resolved to card keys. `resolve` maps the terms' values to cards (default: the
 * format's cards table; an archetype's Results resolve against its own cards first).
 */
export async function pageCardTerms(sp: SearchParams, resolve: Resolve = resolveCards): Promise<PageCardTerms> {
  const spec = parseCardFilter(sp);
  const resolved = await resolve(spec.terms.map((t) => t.value));
  const keyOf = (i: number) => resolved[i]?.key ?? rawKey(spec.terms[i].value);
  const withKeys = spec.terms.flatMap((t, i) => (t.mode === "with" ? [keyOf(i)] : []));
  const withoutKeys = spec.terms.flatMap((t, i) => (t.mode === "without" ? [keyOf(i)] : []));
  const cards = spec.terms.map((t, i) => ({ name: resolved[i]?.name ?? t.value, found: !!resolved[i]?.key }));
  return {
    spec,
    active: spec.terms.length > 0,
    terms: { withKeys, withoutKeys, match: spec.match, board: spec.board },
    cards,
    keys: spec.terms.map((_, i) => keyOf(i)),
    text: describeCardFilter(cards.map((c, i) => ({ name: c.name, mode: spec.terms[i].mode })), spec.match, spec.board),
    params: cardFilterParams(spec),
  };
}

/** pageCardTerms with the matcher over the card lists (lib/queries listsMatching), for pages that test their lists. */
export async function pageCardFilter(sp: SearchParams, resolve: Resolve = resolveCards): Promise<PageCardFilter> {
  const t = await pageCardTerms(sp, resolve);
  const matcher = await listsMatching(t.terms.withKeys, t.terms.withoutKeys, t.terms.match, t.terms.board);
  return { ...t, matcher };
}
