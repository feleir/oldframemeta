// The card filter shared by the Archetypes index, Rogue and an archetype's Results: up to MAX_CARDS
// cards, each "with" (the list plays it) or "without" (it doesn't); with several "with" cards, a list
// matches when it plays all of them (`match=all`, the default) or any of them (`match=any`); `board`
// restricts the "with" cards to the main deck or the sideboard. Pure: parsing, writing back and the
// chip actions (remove, switch with/without); lib/queries.ts listsMatching does the matching.
// Unit-tested in lib/__tests__/card-filter.test.ts.
//
// URL: `card=` per "with" card and `not=` per "without" card (repeatable; a card key, an oracle id or
// `raw:Name`, or a plain card name), `match=any`, `board=main|side`. Older links keep working:
// `card=X&without=1` (one card, without it) reads as `not=X`.
import { nameKey } from "./card-names";
import type { Board } from "./cards";
import { filtersQuery, type Filters, type SearchParams } from "./filters";

export const MAX_CARDS = 6;

/** The card filter's query-string keys (`without` only in older links). */
export const CARD_FILTER_KEYS = ["card", "not", "match", "board", "without"] as const;

export type CardMode = "with" | "without";
export type CardMatch = "all" | "any";
export type CardBoard = Board | null;

export interface CardTerm {
  value: string; // as given in the URL: a key or a card name
  mode: CardMode;
}

export interface CardFilterSpec {
  terms: CardTerm[];
  match: CardMatch;
  board: CardBoard;
}

const list = (v: string | string[] | undefined): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
const clean = (v: string) => v.trim().slice(0, 80);

/** The filter in a page's query string (duplicates and blanks dropped, at most MAX_CARDS cards). */
export function parseCardFilter(sp: SearchParams): CardFilterSpec {
  const legacyWithout = list(sp.without)[0] === "1";
  const terms: CardTerm[] = [];
  const seen = new Set<string>();
  const add = (value: string, mode: CardMode) => {
    const v = clean(value);
    const k = nameKey(v);
    if (!v || seen.has(k) || terms.length >= MAX_CARDS) return;
    seen.add(k);
    terms.push({ value: v, mode });
  };
  for (const v of list(sp.card)) add(v, legacyWithout ? "without" : "with");
  for (const v of list(sp.not)) add(v, "without");
  const b = list(sp.board)[0];
  return { terms, match: list(sp.match)[0] === "any" ? "any" : "all", board: b === "main" || b === "side" ? b : null };
}

/** The query-string pairs of a filter, in a stable order (empty for no cards). */
export function cardFilterParams(spec: CardFilterSpec): [string, string][] {
  if (!spec.terms.length) return [];
  const out: [string, string][] = spec.terms.map((t) => [t.mode === "with" ? "card" : "not", t.value]);
  const withN = spec.terms.filter((t) => t.mode === "with").length;
  if (spec.match === "any" && withN > 1) out.push(["match", "any"]);
  if (spec.board && withN > 0) out.push(["board", spec.board]);
  return out;
}

/** A query string's pairs with the card filter's replaced by `spec`'s (and `page` dropped). */
export function withCardFilter(pairs: [string, string][], spec: CardFilterSpec): string {
  const drop = new Set<string>([...CARD_FILTER_KEYS, "page"]);
  const p = new URLSearchParams(pairs.filter(([k]) => !drop.has(k)));
  for (const [k, v] of cardFilterParams(spec)) p.append(k, v);
  return p.toString();
}

/**
 * withCardFilter for a link that asks for a page of results ("Show more" on the archetype page's Results): the card
 * filter as withCardFilter writes it (which resets `page`), then `page` when one is asked for. Without it the
 * archetype page's "Show more" linked to the page it was on (21–25 Nov 2026).
 */
export function withCardFilterPage(pairs: [string, string][], spec: CardFilterSpec, page: string | undefined): string {
  const p = new URLSearchParams(withCardFilter(pairs, spec));
  if (page) p.set("page", page);
  return p.toString();
}

/**
 * A card-filter page's query string: the filters (filtersQuery, with the page's `keep` params) and
 * the card filter `spec`, page reset. `/rogue?${cardFilterQuery(f, keep, spec)}`.
 */
export function cardFilterQuery(f: Filters, keep: Record<string, string>, spec: CardFilterSpec): string {
  return withCardFilter([...new URLSearchParams(filtersQuery(f, keep))], spec);
}

/** The filter without the term at `i`. */
export function removeTerm(spec: CardFilterSpec, i: number): CardFilterSpec {
  return { ...spec, terms: spec.terms.filter((_, j) => j !== i) };
}

/** Switch the term at `i` between with and without. */
export function toggleTerm(spec: CardFilterSpec, i: number): CardFilterSpec {
  return { ...spec, terms: spec.terms.map((t, j) => (j === i ? { ...t, mode: t.mode === "with" ? "without" : "with" } : t)) };
}

/** The filter with the term at `i` set to another card (its mode kept): "Did you mean …". */
export function replaceTerm(spec: CardFilterSpec, i: number, value: string): CardFilterSpec {
  const v = clean(value);
  if (!v || spec.terms.some((t, j) => j !== i && nameKey(t.value) === nameKey(v))) return removeTerm(spec, i);
  return { ...spec, terms: spec.terms.map((t, j) => (j === i ? { ...t, value: v } : t)) };
}

/** Set the term at `i` to "with" or "without". */
export function setTermMode(spec: CardFilterSpec, i: number, mode: CardMode): CardFilterSpec {
  return { ...spec, terms: spec.terms.map((t, j) => (j === i ? { ...t, mode } : t)) };
}

/** The filter with `value` added as a "with" card (no-op when it is there already or the filter is full). */
export function addTerm(spec: CardFilterSpec, value: string): CardFilterSpec {
  const v = clean(value);
  if (!v || spec.terms.length >= MAX_CARDS || spec.terms.some((t) => nameKey(t.value) === nameKey(v))) return spec;
  return { ...spec, terms: [...spec.terms, { value: v, mode: "with" }] };
}

/**
 * The filter in words, with the terms' display names: "with Sylvan Library and Rishadan Port, without
 * Mishra's Factory (main deck)"; "any of" when matching any.
 */
export function describeCardFilter(names: { name: string; mode: CardMode }[], match: CardMatch, board: CardBoard): string {
  const join = (xs: string[], word: string) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${word} ${xs[xs.length - 1]}`);
  const withN = names.filter((n) => n.mode === "with").map((n) => n.name);
  const withoutN = names.filter((n) => n.mode === "without").map((n) => n.name);
  const parts: string[] = [];
  if (withN.length) {
    const where = board === "main" ? " (main deck)" : board === "side" ? " (sideboard)" : "";
    parts.push(match === "any" && withN.length > 1 ? `with any of ${join(withN, "or")}${where}` : `with ${join(withN, "and")}${where}`);
  }
  if (withoutN.length) parts.push(`without ${join(withoutN, "or")}`);
  return parts.join(", ");
}

/**
 * The copies a list plays of the filter's "with" cards, for a result row: "4× main · 2× side" for one
 * card, "Tradewind Rider 4× main; Opalescence 2× side" for several; "" when it plays none of them.
 */
export function copiesText(cards: { key: string; name: string }[], copies: { key: string; board: Board; qty: number }[]): string {
  const parts = cards.flatMap((c) => {
    const sum = (board: Board) => copies.filter((x) => x.key === c.key && x.board === board).reduce((a, x) => a + x.qty, 0);
    const main = sum("main");
    const side = sum("side");
    const where = [main ? `${main}× main` : "", side ? `${side}× side` : ""].filter(Boolean).join(" · ");
    return where ? [{ name: c.name, where }] : [];
  });
  if (cards.length === 1) return parts[0]?.where ?? "";
  return parts.map((p) => `${p.name} ${p.where}`).join("; ");
}
