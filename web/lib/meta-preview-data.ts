// The data behind a meta view's link preview (lib/meta-preview.ts has the words): the same queries the
// home page and /archetypes run (fieldCounts, rangePlaces, the card filter's lists), read for the page's
// metadata and for the share image (app/opengraph-image.tsx).
import type { Metadata } from "next";
import { aidKey, buildMeta } from "./aggregate";
import { pageCardFilter, type PageCardFilter } from "./card-filter-server";
import { monthsBetween, paramsToFilters, type Filters, type SearchParams } from "./filters";
import { comparisonRange, shareChanges, type Change } from "./meta-overview";
import {
  imageFilters,
  isFilteredView,
  keptFilters,
  metaImageUrl,
  metaPreviewDescription,
  metaPreviewTitle,
  pairsToSearch,
  type MetaPage,
  type MetaSummary,
  type MetaView,
} from "./meta-preview";
import { currentCE, currentCurrency, currentFormat } from "./mode";
import { pageFilters } from "./page-filters";
import type { OgChange } from "./og";
import { shareBoundsFor } from "./page-cache";
import { archetypes, fieldCounts, fieldListIds, rangePlaces } from "./queries";
import { shareImageAt, shareImageMeta } from "./site";

/** A row of the share image: an archetype, its share and its change against the range before. */
export interface MetaImageRow {
  name: string;
  share: number;
  change?: OgChange;
}

/** The change mark of a share change, the site's rule: a triangle only beyond normal variation. */
export function changeMark(c: Change | undefined): OgChange | undefined {
  if (!c) return undefined;
  const d = 100 * (c.b - c.a);
  const dir = !c.significant || Math.abs(d) < 0.05 ? "flat" : d > 0 ? "up" : "down";
  return { dir, text: `${d >= 0.05 ? "+" : d <= -0.05 ? "−" : "±"}${Math.abs(d).toFixed(1)}` };
}

/** The view for page search params: the filters as the page parses them, the card filter on /archetypes. */
export async function metaView(page: MetaPage, sp: SearchParams): Promise<{ view: MetaView; cf: PageCardFilter | null; first: string }> {
  const { f, first, format } = await pageFilters(sp);
  const cf = page === "/archetypes" ? await pageCardFilter(sp) : null;
  const active = cf?.matcher.active ? cf : null;
  const v = paramsToFilters(sp);
  return { view: { format, f, explicitRange: v.from !== undefined || v.to !== undefined, cards: active?.text || null }, cf: active, first };
}

/**
 * Counts and the most played archetypes for the filters (with a card filter: the archetypes with a list
 * matching it, as /archetypes lists them), with each one's change when `changes` is asked for.
 */
export async function metaSummary(f: Filters, cf: PageCardFilter | null, first: string, changes = false): Promise<MetaSummary & { rows: MetaImageRow[] }> {
  const prev = changes ? comparisonRange(f.from, f.to, first) : null;
  const [cur, archs, places, prevCounts, lists] = await Promise.all([
    fieldCounts(f, f.from, f.to),
    archetypes(),
    rangePlaces(f),
    prev ? fieldCounts(f, prev[0], prev[1]) : null,
    cf ? fieldListIds(f) : null,
  ]);
  const meta = buildMeta(cur, monthsBetween(f.from, f.to), archs, []);
  const ch = prevCounts ? shareChanges(prevCounts, cur) : null;
  const playing = lists && cf ? new Set(lists.filter((l) => cf.matcher.test(l.lid)).map((l) => aidKey(l.aid))) : null;
  const rows = meta.rows
    .filter((r) => r.arch.id !== null && (!playing || playing.has(aidKey(r.arch.id))))
    .map((r) => ({ name: r.arch.name, share: r.share, change: ch ? changeMark(ch.get(aidKey(r.arch.id))) : undefined }));
  return { decks: meta.total, events: places.inPerson + places.online, archetypes: rows.length, top: rows.slice(0, 3), rows };
}

/**
 * A filtered view's title, description and share image, or null for an unfiltered one (the page keeps its
 * own). The image URL carries only what a shared link keeps; with nothing kept (a region alone), the
 * site's image.
 */
export async function metaPreview(page: MetaPage, sp: SearchParams): Promise<Metadata | null> {
  if (!isFilteredView(page, sp)) return null;
  const { view, cf, first } = await metaView(page, sp);
  const [summary, bounds, ce, currency] = await Promise.all([metaSummary(view.f, cf, first), shareBoundsFor(view.format), currentCE(), currentCurrency()]);
  const title = metaPreviewTitle(view);
  const alt = `${title}: the most played archetypes`;
  const url = metaImageUrl(keptFilters(page, sp, view.format, ce, bounds), view.format, bounds);
  return {
    title: { absolute: `${title} · Old Frame Meta` },
    description: metaPreviewDescription(view, summary),
    ...(url ? shareImageAt(url, alt) : shareImageMeta("/opengraph-image", view.format, alt, currency)),
  };
}

/** The share image's view from its query string: only what a shared link keeps; null without any. */
export async function imageView(search: string): Promise<{ view: MetaView; cf: PageCardFilter | null; first: string } | null> {
  const format = await currentFormat();
  const kept = imageFilters(search, format, await shareBoundsFor(format));
  if (!kept.length) return null;
  return metaView("/archetypes", pairsToSearch(kept));
}
