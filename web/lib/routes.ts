// The site's own URLs, built in one place: a card's, an archetype's, a deck's and an event's page, a search
// hit's page, any path in a format (inFormat, formatQuery: never write `format=oldschool` by hand), a link
// with some query parameters changed, and the first value of a search param.
// Pure (no React, no data), so server pages, client components and lib code all use it;
// unit-tested in lib/__tests__/routes.test.ts.
//
//   cardPath("Lightning Bolt", "oldschool")         // "/cards/lightning-bolt?format=oldschool"
//   archetypePath("burn", filtersQuery(f))         // "/archetypes/burn?from=…"
//   withQuery("/trends?from=2026-08", { gran: "week", top8: null })   // set one, drop the other
//   inFormat("/guide#rule-sets", "oldschool")      // "/guide?format=oldschool#rule-sets"
import type { GameFormat } from "./formats";
import type { CardHit, CardUse } from "./search";
import { slugify } from "./slug";

/** The first value of a search param (Next.js gives an array when a key is repeated). */
export const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** A card's page on this site, in a format (Premodern is the default and is left out); `query` is kept. */
export function cardPath(name: string, format: GameFormat = "premodern", query = ""): string {
  const p = new URLSearchParams(query);
  if (format === "oldschool") p.set("format", "oldschool");
  else p.delete("format");
  const qs = p.toString();
  return `/cards/${slugify(name)}${qs ? `?${qs}` : ""}`;
}

/** A search hit's card page: the current format when the card belongs to it (played or legal there), else the other. */
export function cardHitPath(c: CardHit, format: GameFormat): string {
  const here = c.formats.find((f) => f.format === format);
  const belongs = (u: CardUse | undefined) => !!u && (u.lists > 0 || ["legal", "restricted", "banned"].includes(u.legality ?? ""));
  const target = belongs(here) ? format : (c.formats.find((f) => belongs(f))?.format ?? format);
  return cardPath(c.name, target);
}

/** An archetype's page with a query string (the page has no tabs: one page, top to bottom). */
export function archetypePath(slug: string, query = ""): string {
  return `/archetypes/${slug}${query ? `?${query}` : ""}`;
}

/** The deck builder on a copy of an archetype's typical list, compared with its lists under `query` (the page's filters). */
export function buildPath(slug: string, query = ""): string {
  return `/build?arch=${encodeURIComponent(slug)}${query ? `&${query}` : ""}`;
}

/** A deck's page on this site; Old School links say so (deck ids are per format). */
export function deckPath(id: number, format: GameFormat = "premodern"): string {
  return inFormat(`/decks/${id}`, format);
}

/** An event's page on this site; Old School links say so (event ids are per format). */
export function eventPath(id: number, format: GameFormat = "premodern"): string {
  return inFormat(`/events/${id}`, format);
}

/** The query string that names a format: "format=oldschool", or "" for Premodern (the default, left out). */
export function formatQuery(format: GameFormat): string {
  return format === "oldschool" ? "format=oldschool" : "";
}

/**
 * `href` in a format: Old School adds `format=oldschool` (after the query `href` has, before its
 * #fragment); Premodern removes a `format` it has, else leaves `href` as it is.
 */
export function inFormat(href: string, format: GameFormat): string {
  const h = href.indexOf("#");
  const [base, hash] = h < 0 ? [href, ""] : [href.slice(0, h), href.slice(h)];
  if (format !== "oldschool" && !new URLSearchParams(base.split("?")[1] ?? "").has("format")) return href;
  return withQuery(base, { format: format === "oldschool" ? "oldschool" : null }) + hash;
}

/** `href` with some query parameters set, and those given null or undefined removed (others kept, in place). */
export function withQuery(href: string, params: Record<string, string | null | undefined>): string {
  const [path, q = ""] = href.split("?");
  const p = new URLSearchParams(q);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) p.delete(k);
    else p.set(k, v);
  }
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}
