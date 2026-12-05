// The deck builder's API URLs (/api/build, /api/build/cards, /api/build/seed), built in one place.
// The page sends format, currency and the CE setting explicitly so the URL alone decides the answer
// (cacheable JSON). Pure, so the builder and the offline table view share it; unit-tested in
// lib/__tests__/build-api.test.ts.
//
//   buildDataUrl(base, { format, currency, ce })              // "/api/build?arch=burn&from=…&format=…&cur=…"
//   buildApiUrl("/api/build/cards", p, { format, currency: "eur", ce: null })
import { baseParams, type Base } from "./builder";
import type { Currency } from "./currency";
import type { GameFormat } from "./formats";

/** The request settings a build API answer depends on; `ce` null leaves it out (a format without Collectors' Edition). */
export interface BuildApiMode {
  format: GameFormat;
  currency: Currency;
  ce: boolean | null;
}

/** `path` with `params`, then format, currency and (when not null) CE, in that order. */
export function buildApiUrl(path: string, params: URLSearchParams | [string, string][], { format, currency, ce }: BuildApiMode): string {
  const p = new URLSearchParams(params);
  p.set("format", format);
  p.set("cur", currency);
  if (ce !== null) p.set("ce", ce ? "1" : "0");
  return `${path}?${p}`;
}

/** The archetype's numbers for a base (lib/builder-queries.ts). */
export function buildDataUrl(base: Base, mode: BuildApiMode): string {
  return buildApiUrl("/api/build", baseParams(base), mode);
}

/** Cards by name (`n`) or oracle id (`id`). */
export function buildCardsUrl(q: { n?: string[]; id?: string[] }, mode: BuildApiMode): string {
  const p = new URLSearchParams();
  for (const n of q.n ?? []) p.append("n", n);
  for (const id of q.id ?? []) p.append("id", id);
  return buildApiUrl("/api/build/cards", p, mode);
}

/** The ideas for a list started from a card: the base's filters without its archetype (the card's lists are the field's). */
export function buildSeedUrl(id: string, base: Base, mode: BuildApiMode): string {
  return buildApiUrl("/api/build/seed", [...baseParams({ ...base, arch: null }), ["id", id]], mode);
}
